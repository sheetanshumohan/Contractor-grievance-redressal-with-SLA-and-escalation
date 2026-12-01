# Contractor Grievance Redressal Portal

A full-stack **Contractor Grievance Redressal Portal with Working-Day SLA Tracking and Automatic Escalation** for a highway road project.

---

## One-Command Start

```bash
docker compose up --build
```

- **Web Portal:** `http://localhost:3000`
- **API & Health Check:** `http://localhost:4000/health` (also proxied at `http://localhost:3000/health`)

_(Seed data—admin, 3 road packages, 2 contractor companies, 7 officers across Levels 1–3, current-year holidays, and all 21 `category × package` routing rules—loads automatically on startup.)_

---

## Why This Stack

| Layer        | Choice                                         | Rationale                                                                                                                                                           |
| ------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Backend**  | Node 20 + Express + TypeScript                 | Fast, strongly-typed REST API with Zod schema validation, `helmet`, `cookie-parser`, and `express-rate-limit`.                                                      |
| **Database** | MongoDB 7 (Single-Node Replica Set `rs0`)      | Supports multi-document ACID transactions (`session.withTransaction`) so grievance updates, `escalations`, `auditLog`, and `notificationsOutbox` commit atomically. |
| **Auth**     | JWT in `httpOnly` Cookies + `bcrypt`           | Prevents XSS token theft while supporting seamless multi-replica stateless auth.                                                                                    |
| **Frontend** | React + Vite + TypeScript                      | Fast SPA served by Nginx in Docker, load-balancing `/api/*` and `/health` across API replicas.                                                                      |
| **Testing**  | Vitest + `supertest` + `mongodb-memory-server` | Runs real MongoDB replica-set transactions, concurrency races, and HTTP security attacks in CI/local.                                                               |

---

## Architecture Diagram

```mermaid
flowchart LR
  User["Browser (Contractor / Officer / Admin)"] -->|"Port 3000 (SPA) / Port 4000 (API)"| Nginx["web (Nginx Reverse Proxy)"]
  Nginx -->|"Round-Robin DNS (api:4000)"| Api1["api-1 (Express + Scheduler)"]
  Nginx -->|"Round-Robin DNS (api:4000)"| Api2["api-2 (Express + Scheduler)"]
  Api1 -->|"Transactions + Unique Indexes"| Mongo["mongo (Replica Set rs0)"]
  Api2 -->|"Transactions + Unique Indexes"| Mongo
```

---

## Data Model Diagram

```mermaid
erDiagram
  COMPANIES ||--o{ USERS : employs
  COMPANIES ||--o{ GRIEVANCES : raises
  PACKAGES ||--o{ ROUTING_RULES : configures
  PACKAGES ||--o{ GRIEVANCES : scopes
  USERS ||--o{ GRIEVANCES : creates
  GRIEVANCES ||--o{ GRIEVANCE_MESSAGES : "public thread"
  GRIEVANCES ||--o{ INTERNAL_NOTES : "private notes (separate)"
  GRIEVANCES ||--o{ ATTACHMENTS : "public | internal"
  GRIEVANCES ||--o{ ESCALATIONS : "unique(grievanceId, fromLevel)"
  GRIEVANCES ||--o{ NOTIFICATIONS_OUTBOX : "email + in_app"
  GRIEVANCES ||--o{ AUDIT_LOG : "hash-chained append-only"
```

---

## Working-Day SLA Convention (IST)

All dates, deadlines, and cutoffs are evaluated in **IST (`Asia/Kolkata`, UTC+05:30)** by the single pure module [apps/api/src/lib/workingCalendar.ts](apps/api/src/lib/workingCalendar.ts), using [apps/api/src/config/sla.ts](apps/api/src/config/sla.ts) (one-line edits for every SLA constant):

- **Non-working days:** Every Sunday, the **2nd and 4th Saturday** of each month (1st, 3rd, and 5th Saturdays are working days), and any holiday in the `holidays` collection.
- **Effective start day (Day 0):**
  - Submitted on a working day **at or before 18:00:00 IST** → Day 0 is that same IST calendar day.
  - Submitted **after 18:00:00 IST** or on a **non-working day** → Day 0 is the next working day.
- **Deadlines:** `addWorkingDays(start, N)` sets the deadline to **18:00:00 IST** on the **Nth working day strictly after Day 0** (`L1 ack = 2`, `L1 resolve = 7`, `L2 = 5`, `L3 = 5`, `Auto-close = 10` working days).
- **Clock Pause:** While `Awaiting contractor`, `pausedAt` is recorded and the escalation scheduler skips the grievance. On contractor reply, `countPausedWorkingDays(pausedAt, now)` shifts `currentDeadline` forward by the exact paused working days while `originalDeadline` remains unchanged.
- **Reopened Grievances:** A contractor may dispute a `Resolved` grievance within `REOPEN_WINDOW_DAYS` (10 days). On reopen, it stays at the **same `currentLevel`** (`1`, `2`, or `3`) and receives a fresh resolution deadline (`L1 = 7`, `L2 = 5`, `L3 = 5` working days) from `effectiveStartDate(reopenedAt)`.

---

## Escalation Idempotency Design

Automatic escalation ([apps/api/src/services/escalationService.ts](apps/api/src/services/escalationService.ts) & [apps/api/src/services/scheduler.ts](file:///c:/Users/VICTUS/Desktop/Rodic%20Assignment/apps/api/src/services/scheduler.ts)) runs an in-process sweep on startup (catch-up) and every 30 seconds across all API replicas without HTTP triggers:

1. **Guarded Atomic Claim:** `GrievanceModel.findOneAndUpdate` filters on `{ _id, currentLevel: N, status: { $in: OPEN_ESCALATABLE_STATUSES }, breached: false, currentDeadline: { $lte: now } }` inside a MongoDB transaction. If another replica already claimed level `N`, `findOneAndUpdate` returns `null` and aborts cleanly.
2. **Database Unique Index:** `escalations` has a unique compound index `{ grievanceId: 1, fromLevel: 1 }`. Even under simultaneous sweeps, a second insert for the same level throws `E11000` and rolls back the entire transaction.
3. **Sequential Multi-Level Catch-Up:** After a large clock jump, the sweep loops level-by-level (`1 -> 2 -> 3 -> Breached`), computing each level's `+5` working-day deadline from the prior expired deadline.
4. **Escalated-Level Acknowledgement:** Level 2 and Level 3 receive a single 5-working-day resolution deadline (`L2_RESOLVE_WORKING_DAYS` / `L3_RESOLVE_WORKING_DAYS`). If a grievance escalated while still `Submitted`, the receiving L2/L3 officer can acknowledge it (`Submitted -> Acknowledged`) and continue review.

---

## Private-Notes Security & Audit Integrity

- **Separate Collection:** Internal notes live in `internalNotes` (never embedded on `grievances`).
- **Role-Gated Routes & DTO Whitelisting:**
  - `GET/POST /api/grievances/:id/internal-notes` and `GET /api/internal-notes/:noteId` require `l1_officer | l2_officer | l3_officer | admin` (`403` for contractors).
  - `GET /api/grievances/:id` omits `internalNotes`, filters `attachments` by `visibility: 'public'`, and filters `auditTrail` by `isInternal: false` for contractors.
  - `GET /api/grievances/export` (CSV) and `GET /api/grievances/export.xlsx` (Excel) exclude all internal columns and cross-company rows for contractors.
  - `GET /api/grievances/:id` returns `404` when a contractor requests another company's grievance.
- **NoSQL Injection & Abuse Protection:** Global operator sanitizer ([apps/api/src/middleware/sanitize.ts](apps/api/src/middleware/sanitize.ts)) rejects `$`-prefixed or `.`-containing keys (`400`), `helmet` headers, `httpOnly` + `SameSite=Lax` JWT cookies, `multer` 2 MB + MIME allowlist, and login rate limiting (`429`).
- **Hash-Chained Append-Only Audit Log:** Each `auditLog` entry stores `seq`, `prevHash`, and SHA-256 `hash`; Mongoose pre-hooks reject updates/deletes, no edit/delete routes exist, and `GET /api/admin/audit/verify` detects any raw DB tampering.

---

## Test Clock Usage (`DEV_MODE=true`)

Business logic never calls `Date.now()` or `new Date()` (enforced by ESLint `no-restricted-syntax` and `noForbiddenDate.test.ts`). All time flows through `clock.now()` ([apps/api/src/services/clock.ts](apps/api/src/services/clock.ts)), backed by the `systemClock` MongoDB collection with a `<= 1s` cache across replicas.

When `DEV_MODE=true` (returns `404` when `false`), admins can control time via **Admin → Test Clock (DEV)** in the UI or via API:

- `POST /api/admin/clock/set` `{ "date": "2026-12-04T17:00:00+05:30" }`
- `POST /api/admin/clock/jump` `{ "days": 7, "hours": 2 }`
- `POST /api/admin/clock/reset`

---

## Variant A: High-Value Escalation Bypass

- Configured in [apps/api/src/config/sla.ts](apps/api/src/config/sla.ts) (`HIGH_VALUE_THRESHOLD_INR: 2_500_000`) and isolated in [apps/api/src/lib/variantRules.ts](apps/api/src/lib/variantRules.ts).
- Grievances with `amount > 2,500,000` (strictly greater than ₹25 lakh) skip Level 1 and start at `currentLevel = 2` with a `5`-working-day resolution deadline (`L2_RESOLVE_WORKING_DAYS`).
- `assignedOfficers` still snapshots `{ l1, l2, l3 }`, the Level 2 officer must still acknowledge, and an audit entry `"started at Level 2: amount over threshold"` is recorded. Escalation proceeds `Level 2 -> Level 3 -> Breached`.

---

## Seed Logins (Auto-Seeded on Startup)

| Role                    | Email                   | Password         | Scope / Notes                 |
| ----------------------- | ----------------------- | ---------------- | ----------------------------- |
| Admin                   | `admin@rodic.in`        | `Admin@123`      | Full portal admin             |
| Contractor (Apex)       | `contractor1@apex.in`   | `Contractor@123` | Apex InfraBuild Pvt Ltd       |
| Contractor (Apex)       | `contractor2@apex.in`   | `Contractor@123` | Apex InfraBuild Pvt Ltd       |
| Contractor (Bharat)     | `contractor1@bharat.in` | `Contractor@123` | Bharat Highways & Bridges Ltd |
| Contractor (Bharat)     | `contractor2@bharat.in` | `Contractor@123` | Bharat Highways & Bridges Ltd |
| Level 1 Officer (Pkg 1) | `l1.pkg1@rodic.in`      | `Officer@123`    | Package 1 Engineer            |
| Level 1 Officer (Pkg 2) | `l1.pkg2@rodic.in`      | `Officer@123`    | Package 2 Engineer            |
| Level 1 Officer (Pkg 3) | `l1.pkg3@rodic.in`      | `Officer@123`    | Package 3 Engineer            |
| Level 2 Officer         | `l2.north@rodic.in`     | `Officer@123`    | Project Director (Pkg 1 & 2)  |
| Level 2 Officer         | `l2.south@rodic.in`     | `Officer@123`    | Project Director (Pkg 3)      |
| Level 3 Officer         | `l3.hq1@rodic.in`       | `Officer@123`    | Chief Engineer (Pkg 1)        |
| Level 3 Officer         | `l3.hq2@rodic.in`       | `Officer@123`    | Chief Engineer (Pkg 2 & 3)    |

---

## Running Tests & E2E

```bash
# Install dependencies (local dev)
npm install

# Lint, Typecheck, and Production Build
npm run lint
npm run typecheck
npm run build

# Unit & Integration Tests (13 test files, 67 tests via mongodb-memory-server replica set)
npm test

# End-to-End Panel Scenario against running Docker Compose stack
docker compose up -d --wait
npm run e2e
```

---

## Assumptions

1. **Multi-replica API routing in Docker Compose:** `api` runs with `deploy.replicas: ${API_REPLICAS:-2}` without binding fixed host ports directly; `web` (Nginx) load-balances `/api/*` and `/health` across `api:4000` via Docker DNS on host ports `3000` and `4000`.
2. **Clock module caching and precision:** `clock.now()` is async, reads the shared `systemClock` document in MongoDB, and caches for at most `1000ms` so all replicas converge within 1 second.
3. **`clock.jump(ms)` across modes:** Jumping in `real` mode switches to `offset`; jumping in `offset` adds to the offset; jumping in `fixed` advances the fixed timestamp.
4. **Strict Date ban:** ESLint (`no-restricted-syntax`) and `noForbiddenDate.test.ts` forbid `Date.now()` and `new Date(...)` everywhere outside `clock.ts` and test files.
5. **Duplicate detection threshold:** `POST /api/grievances/check-duplicates` uses normalised-token Jaccard similarity (`>= 0.5`) across the same company, package, and category within 30 days.
6. **Attachment storage:** Attachments (max 2 MB; PDF, PNG, JPEG, TXT) are stored in the `attachments` MongoDB collection so all API replicas serve uploads without a shared filesystem volume.
7. **Acknowledgement vs. resolve deadline:** The 2-working-day acknowledgement deadline is tracked and flagged as overdue, but automatic escalation is driven only by the resolve deadline, as the assignment describes a single deadline per level.
8. **Variant selection:** No variant was assigned, so Variant A was implemented. The variant logic is isolated in `lib/variantRules.ts` so others can be added.

---

## Stretch Features

- **Acknowledgement Letter PDF (`GET /api/grievances/:id/acknowledgement.pdf`):** Generates a downloadable PDF receipt containing grievance metadata, IST SLA deadlines, and assigned officers, scoped by `canAccessGrievance` with no internal notes or internal attachments.
- **Contractor Satisfaction Rating at Closure (`POST /api/grievances/:id/rate` or `rating` on `POST /api/grievances/:id/accept`):** Lets contractors submit a `1–5` score and optional comment at or after closure, recorded in the audit log and averaged on `/api/dashboard`.
- **Excel Register Export (`GET /api/grievances/export.xlsx`):** Downloads a role-scoped `.xlsx` grievance register (internal-note counts are included only for officers/admins and omitted for contractors).

---

## Demo-Only Defaults

For local evaluation and demo convenience, the repository ships with:
- `DEV_MODE=true` (enables the `/api/admin/clock/*` test-clock endpoints)
- A default `JWT_SECRET` (`dev-only-jwt-secret-change-me` in [docker-compose.yml](docker-compose.yml) and [apps/api/src/config/env.ts](apps/api/src/config/env.ts))
- MongoDB port `27017` published to the host (`27017:27017` in [docker-compose.yml](docker-compose.yml))

Before any production deployment, set `DEV_MODE=false`, configure a strong random `JWT_SECRET`, and remove the published `27017:27017` MongoDB port so the database is accessible only on the internal network.

---

## Known Limitations

- **Attachment size & storage:** File uploads are capped at 2 MB and stored in the MongoDB `attachments` collection rather than external object storage.
- **Outbox-only emails:** Email notifications are persisted to the `notificationOutbox` MongoDB collection rather than sent through an external SMTP/SES provider.
- **Flag-only acknowledgement deadline:** The 2-working-day `ackDeadline` sets `ackOverdue` and dashboard counts, but automatic escalation is driven solely by the resolve deadline (see [Assumptions](#assumptions)).
