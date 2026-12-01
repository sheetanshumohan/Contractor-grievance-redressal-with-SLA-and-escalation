# Presentation Outline (11 Slides)

## Slide 1: Title & Problem Statement

- **Title:** Contractor Grievance Redressal Portal with SLA & Automatic Escalation
- **Problem:** Road-project contractor complaints (unpaid running bills, uninspected RFIs, land hindrance, drawing delays) arrive via ad-hoc letters/emails, get lost, miss deadlines, and turn into legal disputes.
- **Goal:** Track every grievance to closure with IST working-day SLAs, clock pauses, zero-leak private notes, and idempotent automatic escalation across 3 officer tiers.
- **Speaker Notes:** Introduce the assignment context and emphasize why correctness of working-day math, idempotency across replicas, and strict contractor isolation matter most.

## Slide 2: System Architecture & Tech Stack

- **Stack:** Node 20 + Express (TypeScript), MongoDB 7 single-node replica set (`rs0`), React + Vite, Nginx reverse proxy, JWT `httpOnly` cookies, `bcrypt`, `zod`, `helmet`, rate limiting.
- **One-Command Start:** `docker compose up --build` starts `mongo` (auto-initialized replica set), `api` (2 replicas), and `web` (Nginx load-balancing `/api/*` and `/health`).
- **Speaker Notes:** Explain why Nginx sits in front of `api-1` and `api-2` and why MongoDB runs as a replica set (required for multi-document ACID transactions).

## Slide 3: Data Model & Snapshot Isolation

- **14 Collections:** `users`, `companies`, `packages`, `routingRules` (versioned), `holidays`, `grievances`, `grievanceMessages` (public), `internalNotes` (separate), `attachments` (`public | internal`), `escalations` (unique `{ grievanceId, fromLevel }`), `notificationsOutbox`, `auditLog`, `systemClock`, `counters`.
- **Key Design:** `grievances.assignedOfficers` snapshots `{ l1, l2, l3 }` at creation so admin routing edits affect only new grievances.
- **Speaker Notes:** Walk through the separation of `grievanceMessages` vs `internalNotes` and why `counters` guarantees atomic `GRV-YYYY-NNNN` numbers.

## Slide 4: IST Working-Day Calendar (`workingCalendar.ts`)

- **Single Source of Arithmetic:** All dates in `Asia/Kolkata` (UTC+05:30).
- **Rules:** Skips Sundays, 2nd & 4th Saturdays, and DB holidays; submissions after `18:00 IST` or on non-working days start from the next working day (Day 0); deadlines fall at `18:00 IST` on Day N.
- **Pause Math:** `countPausedWorkingDays` counts working days elapsed while `Awaiting contractor` and shifts `currentDeadline` forward on reply while preserving `originalDeadline`.
- **Speaker Notes:** Walk through the panel scenario: Friday 17:00 IST submission with Monday holiday → Ack Tue Dec 8 18:00, Resolve Tue Dec 15 18:00; 2-WD pause shifts Resolve to Thu Dec 17 18:00.

## Slide 5: Shared Test Clock & `Date` Ban

- **Problem:** Testing multi-day SLAs and escalations across 2 API replicas without waiting real days.
- **Solution:** `clock.now()` backed by `systemClock` collection (`real | fixed | offset`) with `<= 1s` cache, plus `/api/admin/clock` gated by `DEV_MODE=true`.
- **Guardrail:** ESLint `no-restricted-syntax` + `noForbiddenDate.test.ts` fail the build if `Date.now()` or `new Date()` is used outside `clock.ts` and tests.
- **Speaker Notes:** Highlight how this guarantees every business rule and test uses the exact same controllable clock across all containers.

## Slide 6: State Machine & Hash-Chained Audit Log

- **State Machine:** Single `TRANSITION_TABLE` (`Submitted -> Acknowledged -> Under review <-> Awaiting contractor -> Resolved -> Closed | Reopened`), enforcing allowed roles and 10-day reopen window.
- **Tamper-Evident Audit:** Every transition writes an `auditLog` entry in the same MongoDB transaction, linking `seq`, `prevHash`, and SHA-256 `hash`.
- **Verification:** `GET /api/admin/audit/verify` detects any direct DB tampering; Mongoose pre-hooks block updates/deletes.
- **Speaker Notes:** Mention how `Reopened` keeps the grievance's `currentLevel` and resets its resolution deadline to a fresh L1/L2/L3 working-day window.

## Slide 7: Idempotent Automatic Escalation

- **Background Scheduler:** Runs catch-up sweep on startup and every 30s inside each API replica.
- **Triple Concurrency Guard:**
  1. Guarded atomic `findOneAndUpdate` (`currentLevel`, open status, `currentDeadline <= now`).
  2. Unique index `{ grievanceId: 1, fromLevel: 1 }` on `escalations`.
  3. Multi-document MongoDB transaction (`grievance` + `escalation` + `auditLog` + `notificationsOutbox`).
- **Looping:** Handles big clock jumps by escalating L1 → L2 (+5 WD) → L3 (+5 WD) → `Breached`, plus 10-WD auto-close for `Resolved` grievances.
- **Speaker Notes:** Emphasize the `Promise.all` of 5 concurrent sweeps test and the live Docker container restart test proving zero duplicate escalations.

## Slide 8: Security & Zero-Leak Architecture

- **Cross-Company Isolation:** Contractors only see their own company's grievances (`404` on other companies' IDs).
- **Private Notes & Attachments:** Separate `internalNotes` collection + `visibility: 'internal'` attachments; `403`/`404` on direct ID access; omitted from contractor detail, audit trail, notifications, CSV, and Excel exports.
- **Hardening:** Global NoSQL operator sanitizer (`$` / `.` keys rejected `400`), `helmet`, `httpOnly` + `SameSite=Lax` cookies, 2 MB + MIME upload limits, and login rate limiting (`429`).
- **Speaker Notes:** Summarize the 7 automated attack tests in `security.test.ts`.

## Slide 9: Variant A — High-Value Escalation Bypass

- **Rule:** Grievances with `amount > ₹25,00,000` (`2,500,000` INR, strictly greater) skip Level 1 and start at Level 2 with a 5-working-day deadline.
- **Design:** Threshold in `sla.ts`, decision isolated in `variantRules.ts`; `assignedOfficers` still snapshots `{ l1, l2, l3 }`, L2 still acknowledges, and audit records `"started at Level 2: amount over threshold"`.
- **Speaker Notes:** Point out boundary tests: `2,500,000` stays at L1, `2,500,001` starts at L2, and escalation from L2 produces only L2 and L3 rows.

## Slide 10: Automated Tests, E2E & Stretch Features

- **Unit & Integration Tests:** **13 test files, 64 tests passing** (Vitest + `supertest` + `mongodb-memory-server` replica set), including 98.88% statement coverage on `workingCalendar.ts`.
- **E2E Panel Script (`npm run e2e`):** Runs end-to-end against live Docker Compose (`api-1` + `api-2` + `mongo`), including container restarts, printing all `PASS`.
- **Stretch Features:** `pdfkit` Acknowledgement Letter PDF, 1–5 Contractor Satisfaction Rating at closure (on Dashboard), and `exceljs` Register Export (contractor-safe).
- **Speaker Notes:** Show the `npm test` and `npm run e2e` results tables.

## Slide 11: Live Demo Walkthrough & Key Learnings

- **Demo Flow:** Login as contractor → duplicate check warning → raise grievance → L1 pause & internal note → contractor reply (deadline +2 WD) → admin test clock jump → automatic escalation & dashboard → PDF & Excel export.
- **Key Learnings:**
  - Time must be an injected/shared service from Day 1 (`clock.now()` + ESLint guard).
  - Concurrency safety requires both atomic conditional updates and DB unique indexes.
  - Separating sensitive collections (`internalNotes`) prevents accidental serialization leaks.
- **Speaker Notes:** Wrap up and invite panel questions or live-change requests.
