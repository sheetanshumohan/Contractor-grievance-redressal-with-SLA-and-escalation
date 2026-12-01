# 4-Minute Panel Demo & Screen-Recording Script

Follows the exact panel scenario: **Friday 17:00 + Monday holiday** → **Pause 2 working days** → **Jump + Restart + Jump (1 escalation per level)** → **Contractor API security attack via `curl`**.

---

## Pre-Recording Reset (Clean State)

Run this before starting your screen recording to wipe any previous test data, re-seed all 12 demo users, and ensure all containers (`mongo`, 2 `api` replicas, `web`) are healthy:

```bash
# Bash / Git Bash
docker compose down -v && docker compose up -d --build --wait
```

```powershell
# Windows PowerShell
docker compose down -v; docker compose up -d --build --wait
```

Verify the stack is healthy:
- Web UI: `http://localhost:3000`
- API Health: `http://localhost:4000/health`

---

## 0:00 – 0:35 | Setup: Add Monday Holiday & Set Test Clock to Friday 17:00 IST

**Clicks:**
1. Open `http://localhost:3000` and log in as **Admin** (`admin@rodic.in` / `Admin@123`).
2. Click **Admin** in the top navigation → **Holidays** sub-tab.
3. Enter Date `2026-12-07`, Name `Panel Monday Holiday` → click **Add Holiday**.
4. Click **Test Clock (DEV)** sub-tab.
5. Enter `2026-12-04T17:00:00+05:30` → click **Set Absolute Time**.
6. Click **Log out**.

**What to say:**
> "Our portal enforces IST working days with an 18:00 cutoff, skipping Sundays, 2nd/4th Saturdays, and configured holidays. First, as Admin, I add Monday Dec 7 as a holiday and set the shared MongoDB test clock to Friday Dec 4 at 17:00 IST — one hour before the cutoff."

**Expected on screen:**
- `2026-12-07 — Panel Monday Holiday` appears in the Holidays table.
- Header/clock banner updates to `Fri, 04 Dec 2026, 17:00 IST (fixed)`.

---

## 0:35 – 1:25 | Raise Grievance (Friday 17:00 + Monday Holiday Deadlines)

**Clicks:**
1. Log in as **Contractor** (`contractor1@apex.in` / `Contractor@123`).
2. Click **+ Raise Grievance**.
3. Select Package `PKG-1`, Category `payment delay`, Subject `IPC 14 Payment Delay`, Description `Testing Friday 17:00 + Monday holiday SLA`, Amount `500000`.
4. Click **Submit Grievance**.

**What to say:**
> "Now as Apex InfraBuild, I raise a ₹5 lakh grievance for Package 1 at Friday 17:00 IST. Because it is before 18:00 IST, Day 0 is Friday Dec 4. Saturday Dec 5 is the 1st Saturday (working day), Sunday Dec 6 and Monday Dec 7 (our holiday) are skipped. So the 2-working-day acknowledgement deadline lands on Tuesday Dec 8 at 18:00 IST, and the 7-working-day Level 1 resolve deadline lands on Tuesday Dec 15 at 18:00 IST."

**Expected on screen:**
- Grievance `GRV-2026-0001` opens at **Level 1**, status **Submitted**.
- **Acknowledge Deadline:** `08 Dec 2026, 06:00 pm` (IST)
- **Original Deadline** & **Current Deadline:** `15 Dec 2026, 06:00 pm` (IST)

---

## 1:25 – 2:15 | Officer Actions, Private Note, & 2-Working-Day Pause

**Clicks:**
1. Log out → log in as **Level 1 Officer** (`l1.pkg1@rodic.in` / `Officer@123`).
2. Open `GRV-2026-0001`.
3. Click **Acknowledge** → click **Start Review**.
4. In **Internal Notes (Officers & Admin Only)**, type `CONFIDENTIAL_OFFICER_CHECK` → click **Add Internal Note**.
5. In **Request Info (Pauses SLA)**, type `Please upload signed IPC bill` → click **Request Info**.
6. *(Jump +2 working days across Sun Dec 6 & Mon Dec 7 holiday)*: Log out → log in as **Admin** → **Admin → Test Clock (DEV)** → set `2026-12-08T17:00:00+05:30` and click **Set Absolute Time** → log out.
7. Log in as **Contractor** (`contractor1@apex.in` / `Contractor@123`) → open `GRV-2026-0001` → type `Signed bill attached` in **Reply to Officer** → click **Send Reply**.

**What to say:**
> "As the Level 1 officer, I acknowledge, start review, and add a confidential internal note that contractors can never see. When I request info, the status becomes 'Awaiting contractor' and the SLA clock pauses. After jumping 2 working days forward, the contractor replies: notice `totalPausedWorkingDays` becomes 2, `originalDeadline` stays Dec 15, and `currentDeadline` shifts +2 working days to Dec 17 at 18:00 IST."

**Expected on screen:**
- While paused: badge shows **Clock Paused**.
- After contractor reply: status returns to **Under review**, **Paused Working Days** = `2`, **Original Deadline** = `15 Dec 2026, 06:00 pm`, **Current Deadline** = `17 Dec 2026, 06:00 pm`.
- Internal note `CONFIDENTIAL_OFFICER_CHECK` is **not visible** in the contractor view.

---

## 2:15 – 3:05 | Jump → Restart API → Jump (Atomic Escalation, Zero Duplicates)

**Clicks & Terminal:**
1. Log out → log in as **Admin** (`admin@rodic.in` / `Admin@123`) → **Admin → Test Clock (DEV)**.
2. Click **Jump +1 Week** **twice** (`2026-12-08` → `2026-12-22`, past the Dec 17 L1 deadline) and wait ~30s for the background scheduler to escalate Level 1 → Level 2.
3. In terminal, restart one of the two API replicas to prove state survives restarts and replicas don't double-escalate:
   ```bash
   docker restart rodicassignment-api-2
   ```
4. In **Admin → Test Clock (DEV)**, click **Jump +1 Week** once (`2026-12-22` → `2026-12-29`, past the Dec 24 L2 deadline) and wait ~30s for Level 2 → Level 3.
5. Open `GRV-2026-0001` and scroll to **Audit Trail**.

**What to say:**
> "Now I jump past the Level 1 deadline. Two API replicas are running behind Nginx, using an atomic `findOneAndUpdate` claim plus a unique `(grievanceId, fromLevel)` index inside a MongoDB transaction. Even after restarting `api-2` mid-demo and jumping another week past Level 2, each level escalates strictly once: Level 1 to Level 2, then Level 2 to Level 3."

**Expected on screen:**
- Grievance badge shows **Level 3**.
- **Audit Trail** shows exactly one `ESCALATED` entry for `1 -> 2` and one for `2 -> 3` (no duplicate escalations).

---

## 3:05 – 4:00 | Contractor API Security Attack (`curl`)

Run these commands in your terminal (with `GRV_ID` set to the grievance ID from the URL and `NOTE_ID` from the officer's internal note, or run `npm run e2e` for the automated check):

```bash
# 1. Log in as Apex contractor (owner of PKG-1 grievance)
curl -s -c apex.cookies -X POST http://localhost:4000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"contractor1@apex.in","password":"Contractor@123"}'

# 2. Try to list internal notes on own grievance -> 403 Forbidden
curl -i -b apex.cookies "http://localhost:4000/api/grievances/<GRV_ID>/internal-notes"

# 3. Try direct internal-note ID lookup -> 403 Forbidden
curl -i -b apex.cookies "http://localhost:4000/api/internal-notes/<NOTE_ID>"

# 4. Log in as rival company (Bharat) and try to read Apex's grievance -> 404 Not Found
curl -s -c bharat.cookies -X POST http://localhost:4000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"contractor1@bharat.in","password":"Contractor@123"}'

curl -i -b bharat.cookies "http://localhost:4000/api/grievances/<GRV_ID>"
```

**What to say:**
> "Finally, if a contractor bypasses the UI and attacks the API directly with `curl`: listing internal notes returns `403 Forbidden`, guessing a direct `:noteId` returns `403 Forbidden` (and an officer from another package gets `404`), and a rival contractor from Bharat trying to read Apex's grievance gets `404 Not Found` with zero leaked internal data."

**Expected on screen:**
- Requests 2 & 3 return `HTTP/1.1 403 Forbidden` with `{"error":{"code":"FORBIDDEN",...}}`.
- Request 4 returns `HTTP/1.1 404 Not Found` with `{"error":{"code":"GRIEVANCE_NOT_FOUND",...}}`.
- Clean up cookie jars after recording: `rm -f apex.cookies bharat.cookies` (or `Remove-Item apex.cookies, bharat.cookies` in PowerShell).
