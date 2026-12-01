# Contractor Grievance Redressal Portal

A Contractor Grievance Redressal Portal with working-day SLA tracking, clock pause, and automatic escalation for a road construction project.

## Quick Start

```bash
docker compose up --build
```

- Web UI: `http://localhost:3000`
- API Health Check: `http://localhost:4000/health` (and `http://localhost:3000/health`)

## Architecture (Step 1)

- `apps/api`: Node 20 + Express + TypeScript + Mongoose backend.
- `apps/web`: React + Vite + TypeScript frontend (served via Nginx in Docker, proxying `/api/*` and `/health` across the `api` replicas).
- `mongo`: MongoDB 7 single-node replica set (`rs0`) auto-initialised by its Docker healthcheck.
- `apps/api/src/config/sla.ts`: Centralised SLA constants (all times in `Asia/Kolkata`).
- `apps/api/src/lib/workingCalendar.ts`: Pure IST working-day calendar arithmetic.
- `apps/api/src/services/clock.ts`: Shared `systemClock` MongoDB-backed clock service (`now()`, `setFixed()`, `jump()`, `reset()`) with a max 1-second local cache.

## SLA Day-Counting Convention (IST)

All dates and deadlines are evaluated in **IST (`Asia/Kolkata`, UTC+05:30)**:

- **Non-working days:** Every Sunday, the **2nd and 4th Saturday** of each month (1st, 3rd, and 5th Saturdays are working days), and any holiday configured in the database.
- **Effective start day (Day 0):**
  - If a grievance is submitted on a working day **at or before 18:00:00 IST**, Day 0 is that same IST calendar day.
  - If submitted **after 18:00:00 IST** or on a **non-working day**, Day 0 is the next working day.
- **Deadlines:** `addWorkingDays(start, N)` sets the deadline to **18:00:00 IST** on the **Nth working day strictly after Day 0**.
- **Pauses:** `countPausedWorkingDays(pausedAt, resumedAt)` counts working days in the half-open IST calendar-day interval `(day(pausedAt), day(resumedAt)]`, so resuming shifts the deadline forward by the exact number of working days elapsed during the pause.
- **Reopened Grievances:** A contractor may reopen a `Resolved` grievance within `REOPEN_WINDOW_DAYS` (10 days) of `resolvedAt`. On reopen:
  - **Level:** The grievance stays at the **same `currentLevel`** at which it was resolved (Level 1, 2, or 3).
  - **New Deadline:** `currentDeadline` is reset to `18:00:00 IST` of the Nth working day after `effectiveStartDate(reopenedAt)` using that level's resolution SLA (`L1 = 7`, `L2 = 5`, `L3 = 5` working days), and `reopenCount` is incremented.
- **Escalation & Acknowledgement Logic for Escalated Levels:**
  - Every 30 seconds (plus on startup), the background scheduler sweeps open grievances (`Submitted`, `Acknowledged`, `Under review`, `Reopened` with `breached: false`) whose `currentDeadline <= clock.now()`.
  - Each overdue level escalates at most once (`escalations` unique index on `{ grievanceId, fromLevel }`): Level 1 -> Level 2 (+5 working days), Level 2 -> Level 3 (+5 working days), Level 3 -> `Breached` (`status: 'Breached'`, `breached: true`).
  - Escalated levels (Level 2 and Level 3) do **not** require a separate acknowledgement deadline; they receive a single 5-working-day resolution deadline (`L2_RESOLVE_WORKING_DAYS` / `L3_RESOLVE_WORKING_DAYS`) from the escalation moment. If a grievance was still `Submitted` when escalated, the receiving L2/L3 officer can acknowledge it (`Submitted -> Acknowledged`) and proceed with review.
  - `Resolved` grievances with no contractor reply for `AUTO_CLOSE_WORKING_DAYS` (10 working days) are automatically transitioned to `Closed`.
- **Variant A (High-Value Escalation Bypass):**
  - Implemented in `apps/api/src/lib/variantRules.ts` using `SLA_CONFIG.HIGH_VALUE_THRESHOLD_INR` (`2,500,000` INR / ₹25 lakh).
  - Grievances with `amount > 2,500,000` (strictly greater) skip Level 1 and start at `currentLevel = 2` with a `5`-working-day resolution deadline (`L2_RESOLVE_WORKING_DAYS`).
  - The `assignedOfficers` snapshot still stores `{ l1, l2, l3 }`, the Level 2 officer must acknowledge (`ackDeadline = 2` working days), and an audit entry `"started at Level 2: amount over threshold"` is recorded. Escalation proceeds normally `Level 2 -> Level 3 -> Breached`.

## Local Development

```bash
npm install
npm run lint
npm test
npm run typecheck
```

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

## Assumptions

1. **Multi-replica API routing in Docker Compose:** Because `api` runs with `deploy.replicas: ${API_REPLICAS:-2}`, Docker cannot bind a fixed host port directly to each replica container. The `web` Nginx container acts as the reverse proxy and load-balances across `api:4000` via Docker DNS, exposing the web app on host port `3000` and API traffic on host port `4000` (as well as `/api/*` and `/health` on port `3000`).
2. **Clock module caching and precision:** `clock.now()` is asynchronous because it reads the shared `systemClock` document in MongoDB (cached for at most `CLOCK_CACHE_TTL_MS`, capped at `1000ms`), ensuring all API replicas converge within 1 second after `setFixed()`, `jump()`, or `reset()`.
3. **`clock.jump(ms)` behaviour across modes:** Calling `clock.jump(ms)` while in `real` mode switches to `offset` mode with offset `ms`; calling it in `offset` mode adds `ms` to the existing offset; calling it in `fixed` mode advances the fixed timestamp by `ms`.
4. **Strict Date ban:** ESLint (`no-restricted-syntax`) forbids both `Date.now()` and `new Date(...)` everywhere in `apps/api/src` and `apps/web/src` except `apps/api/src/services/clock.ts` and test files.
5. **Duplicate detection threshold:** `POST /api/grievances/check-duplicates` uses normalised-token Jaccard similarity (lowercase, alphanumeric tokens) with a threshold of `0.5` across grievances from the same company, package, and category within the last `30` days.
6. **Attachment storage:** Attachments (max 2 MB; PDF, PNG, JPEG, TXT) are stored as base64 in the `attachments` MongoDB collection so all API replicas can serve and store uploads without requiring a shared filesystem volume.
