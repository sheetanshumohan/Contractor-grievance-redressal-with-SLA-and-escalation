# Live Demo Change Cheat Sheet

Exact file paths, line numbers, restart commands, and confirmation tests for the 4 practice changes (verified and reverted cleanly).

---

## 1. Change Level 1 Resolve SLA from 7 to 5 Working Days

- **File:** `apps/api/src/config/sla.ts`
- **Line:** `8` (`L1_RESOLVE_WORKING_DAYS: 7,` → `L1_RESOLVE_WORKING_DAYS: 5,`)
- **Command to restart:**
  ```bash
  docker compose up -d --build api
  ```
  *(Or restart `npm run dev` if running locally without Docker.)*
- **Test to run to confirm:**
  ```bash
  npm test --workspace=apps/api -- tests/variantA.test.ts tests/grievances.test.ts
  ```
- **Where it takes effect automatically:**
  - `apps/api/src/lib/variantRules.ts` (line 29) for newly submitted Level 1 grievances
  - `apps/api/src/services/grievanceStateService.ts` (line 26) for reopen SLA calculation

---

## 2. Add a New Holiday Through the Admin UI and Show Deadlines Updating

- **File (UI):** `apps/web/src/components/AdminPanel.tsx`
- **Line (UI):** `366–386` (**Admin → Holidays** form)
- **File (API):** `apps/api/src/routes/adminManage.ts`
- **Line (API):** `34–72` (`POST /api/admin/holidays`)
- **Command to restart:** None required — holidays are stored in `HolidayModel` in MongoDB and read dynamically on every request. Just refresh the grievance list/detail page after adding the holiday.
- **Test to run to confirm:**
  ```bash
  npm test --workspace=apps/api -- tests/grievances.test.ts tests/workingCalendar.test.ts
  ```
- **How deadlines update:**
  - `POST /api/grievances` (`apps/api/src/routes/grievances.ts`, lines 252–258) loads `HolidayModel` dynamically, so any newly created grievance after adding the holiday gets a shifted `ackDeadline` and `currentDeadline`.
  - `GET /api/grievances` and `GET /api/grievances/:id` (`apps/api/src/routes/grievances.ts`, lines 417–424 and 594–598) recompute `slaRemainingWorkingDays` using `HolidayModel`.

---

## 3. Add a New Category `"environmental clearance"`

- **File (Backend):** `apps/api/src/models/constants.ts`
- **Line (Backend):** `11–19` (`GRIEVANCE_CATEGORIES` array; add `'environmental clearance',` after line 17)
- **File (Frontend):** `apps/web/src/api/client.ts`
- **Line (Frontend):** `3–11` (`GRIEVANCE_CATEGORIES` array; add `'environmental clearance',` after line 9)
- **Command to restart:**
  ```bash
  docker compose up -d --build
  ```
  *(Rebuilds both `api` and `web`. On an already-seeded DB, also add routing rules for `"environmental clearance"` under **Admin → Routing Rules** or re-run seeding.)*
- **Test to run to confirm:**
  ```bash
  npm run typecheck && npm test --workspace=apps/api -- tests/authAndSeed.test.ts
  ```

---

## 4. Change Auto-Close Period from 10 to 7 Working Days

- **File:** `apps/api/src/config/sla.ts`
- **Line:** `11` (`AUTO_CLOSE_WORKING_DAYS: 10,` → `AUTO_CLOSE_WORKING_DAYS: 7,`)
- **Command to restart:**
  ```bash
  docker compose up -d --build api
  ```
  *(Or restart `npm run dev` if running locally without Docker.)*
- **Test to run to confirm:**
  ```bash
  npm test --workspace=apps/api -- tests/escalation.test.ts
  ```
- **Where it takes effect automatically:**
  - `apps/api/src/services/escalationService.ts` (line 356 for `autoCloseAt` calculation and line 263 for the auto-close notification message).
