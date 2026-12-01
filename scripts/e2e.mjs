import { execSync } from 'node:child_process';
import assert from 'node:assert/strict';

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:4000';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class CookieClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }

  async request(path, options = {}) {
    const headers = new Headers(options.headers ?? {});
    if (options.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (this.cookies.size > 0) {
      const cookieStr = Array.from(this.cookies.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
      headers.set('Cookie', cookieStr);
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      ...options,
      headers,
    });

    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const pair = raw.split(';')[0];
      if (!pair) continue;
      const eqIdx = pair.indexOf('=');
      if (eqIdx > 0) {
        const name = pair.slice(0, eqIdx).trim();
        const val = pair.slice(eqIdx + 1).trim();
        if (val === '') {
          this.cookies.delete(name);
        } else {
          this.cookies.set(name, val);
        }
      }
    }

    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // non-JSON
    }
    return { status: res.status, json, text };
  }

  async login(email, password) {
    const res = await this.request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    assert.equal(res.status, 200, `Login failed for ${email}: ${res.text}`);
    return res.json.user;
  }
}

async function waitForHealth() {
  for (let i = 0; i < 30; i += 1) {
    try {
      const res = await fetch(`${BASE_URL}/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(500);
  }
  throw new Error('Timed out waiting for /health');
}

function queryEscalationsFromMongo(grievanceId) {
  const out = execSync(
    `docker compose exec -T mongo mongosh --quiet --eval "JSON.stringify(db.getSiblingDB('grievance_portal').escalations.find({grievanceId:ObjectId('${grievanceId}')}).sort({fromLevel:1}).toArray())"`,
    { encoding: 'utf8' },
  ).trim();
  return JSON.parse(out);
}

async function main() {
  await waitForHealth();

  const admin = new CookieClient(BASE_URL);
  const apex = new CookieClient(BASE_URL);
  const bharat = new CookieClient(BASE_URL);
  const l1 = new CookieClient(BASE_URL);

  await admin.login('admin@rodic.in', 'Admin@123');
  await apex.login('contractor1@apex.in', 'Contractor@123');
  await bharat.login('contractor1@bharat.in', 'Contractor@123');
  await l1.login('l1.pkg1@rodic.in', 'Officer@123');

  let createdHolidayId = null;
  const results = [];

  const record = async (name, fn) => {
    try {
      const detail = await fn();
      results.push({ check: name, status: 'PASS', detail });
    } catch (err) {
      results.push({
        check: name,
        status: 'FAIL',
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  };

  try {
    // Ensure Monday 2026-12-07 is a holiday
    const holList = await admin.request('/api/admin/holidays');
    assert.equal(holList.status, 200);
    const existingHol = holList.json.holidays.find((h) => h.date === '2026-12-07');
    if (!existingHol) {
      const holCreate = await admin.request('/api/admin/holidays', {
        method: 'POST',
        body: JSON.stringify({ date: '2026-12-07', name: 'E2E Monday Holiday' }),
      });
      assert.equal(holCreate.status, 201);
      createdHolidayId = holCreate.json.holiday.id;
    }

    let grievanceId = '';
    let noteId = '';

    // (a) Raise grievance on Friday 17:00 IST with Monday holiday
    await record('a) Friday 17:00 + Monday holiday deadlines', async () => {
      const setClock = await admin.request('/api/admin/clock/set', {
        method: 'POST',
        body: JSON.stringify({ date: '2026-12-04T17:00:00+05:30' }),
      });
      assert.equal(setClock.status, 200);
      await sleep(1200);

      const createRes = await apex.request('/api/grievances', {
        method: 'POST',
        body: JSON.stringify({
          packageCode: 'PKG-1',
          category: 'payment delay',
          subject: `E2E Panel Scenario ${Date.now()}`,
          description: 'Testing Friday 17:00 submission with Monday holiday',
          amount: 500000,
        }),
      });
      assert.equal(createRes.status, 201, createRes.text);
      const g = createRes.json.grievance;
      grievanceId = g.id;

      assert.equal(
        g.ackDeadline,
        '2026-12-08T12:30:00.000Z',
        'Ack deadline must be Tue Dec 8 18:00 IST',
      );
      assert.equal(
        g.originalDeadline,
        '2026-12-15T12:30:00.000Z',
        'Resolve deadline must be Tue Dec 15 18:00 IST',
      );
      assert.equal(g.currentDeadline, g.originalDeadline);
      return `${g.number} ack=Dec 8 18:00 IST, resolve=Dec 15 18:00 IST`;
    });

    // (b) Pause for 2 working days -> reply -> deadline moved by exactly 2 WD
    await record('b) Pause 2 working days -> reply shifts currentDeadline +2 WD', async () => {
      assert.ok(grievanceId, 'Grievance not created in step (a)');
      assert.equal(
        (await l1.request(`/api/grievances/${grievanceId}/acknowledge`, { method: 'POST' })).status,
        200,
      );
      assert.equal(
        (await l1.request(`/api/grievances/${grievanceId}/start-review`, { method: 'POST' }))
          .status,
        200,
      );
      assert.equal(
        (
          await l1.request(`/api/grievances/${grievanceId}/request-info`, {
            method: 'POST',
            body: JSON.stringify({ message: 'Provide signed bill' }),
          })
        ).status,
        200,
      );

      // Add internal note for step (d)
      const noteRes = await l1.request(`/api/grievances/${grievanceId}/internal-notes`, {
        method: 'POST',
        body: JSON.stringify({ body: 'E2E_SECRET_INTERNAL_NOTE' }),
      });
      assert.equal(noteRes.status, 201);
      noteId = noteRes.json.internalNote.id;

      // Advance to Tue Dec 8 11:00 IST (Sat Dec 5 + Tue Dec 8 = 2 working days)
      await admin.request('/api/admin/clock/set', {
        method: 'POST',
        body: JSON.stringify({ date: '2026-12-08T11:00:00+05:30' }),
      });
      await sleep(1200);

      const replyRes = await apex.request(`/api/grievances/${grievanceId}/reply`, {
        method: 'POST',
        body: JSON.stringify({ message: 'Signed bill attached' }),
      });
      assert.equal(replyRes.status, 200, replyRes.text);
      const g = replyRes.json.grievance;

      assert.equal(g.status, 'Under review');
      assert.equal(g.totalPausedWorkingDays, 2);
      assert.equal(g.originalDeadline, '2026-12-15T12:30:00.000Z');
      assert.equal(g.currentDeadline, '2026-12-17T12:30:00.000Z');
      return `totalPaused=2, original=Dec 15, current=Dec 17 18:00 IST`;
    });

    // (c) Jump past deadline, restart API, jump again, verify 1 escalation per level
    await record('c) Jump -> restart API -> jump -> 1 escalation per level', async () => {
      assert.ok(grievanceId, 'Grievance not created in step (a)');
      // Jump past Dec 17 18:00 IST
      await admin.request('/api/admin/clock/set', {
        method: 'POST',
        body: JSON.stringify({ date: '2026-12-18T10:00:00+05:30' }),
      });
      await sleep(1200);

      execSync('docker restart rodicassignment-api-1', { stdio: 'ignore' });
      await waitForHealth();
      await sleep(3000);

      // Jump +7 days past Level 2's 5-WD deadline
      await admin.request('/api/admin/clock/jump', {
        method: 'POST',
        body: JSON.stringify({ days: 7 }),
      });
      await sleep(1200);

      execSync('docker restart rodicassignment-api-2', { stdio: 'ignore' });
      await waitForHealth();
      await sleep(3000);

      const escRows = queryEscalationsFromMongo(grievanceId);
      assert.equal(
        escRows.length,
        2,
        `Expected 2 escalations (L1->L2, L2->L3), got ${escRows.length}`,
      );
      assert.deepEqual(
        escRows.map((e) => `${e.fromLevel}->${e.toLevel}`),
        ['1->2', '2->3'],
      );

      const detailRes = await admin.request(`/api/grievances/${grievanceId}`);
      assert.equal(detailRes.status, 200);
      const escAudit = detailRes.json.auditTrail.filter((a) => a.action === 'ESCALATED');
      assert.equal(escAudit.length, 2, 'Expected 2 ESCALATED audit entries');

      return `escalations=[1->2, 2->3], auditEscalations=2`;
    });

    // (d) Cross-company & internal note access refused with no leaks
    await record('d) Cross-company & internal note access refused (no leaks)', async () => {
      assert.ok(grievanceId && noteId, 'Missing grievanceId or noteId');

      const crossCompany = await bharat.request(`/api/grievances/${grievanceId}`);
      assert.equal(crossCompany.status, 404);
      assert.ok(!crossCompany.text.includes('E2E_SECRET_INTERNAL_NOTE'));

      const ownNotesList = await apex.request(`/api/grievances/${grievanceId}/internal-notes`);
      assert.equal(ownNotesList.status, 403);
      assert.ok(!ownNotesList.text.includes('E2E_SECRET_INTERNAL_NOTE'));

      const directNote = await apex.request(`/api/internal-notes/${noteId}`);
      assert.equal(directNote.status, 403);
      assert.ok(!directNote.text.includes('E2E_SECRET_INTERNAL_NOTE'));

      const ownDetail = await apex.request(`/api/grievances/${grievanceId}`);
      assert.equal(ownDetail.status, 200);
      assert.equal(ownDetail.json.internalNotes, undefined);
      assert.ok(!ownDetail.text.includes('E2E_SECRET_INTERNAL_NOTE'));

      return 'cross-company=404, internal-notes=403, direct-note=403, 0 leaks';
    });
  } finally {
    await admin.request('/api/admin/clock/reset', { method: 'POST' }).catch(() => {});
    if (createdHolidayId) {
      await admin
        .request(`/api/admin/holidays/${createdHolidayId}`, { method: 'DELETE' })
        .catch(() => {});
    }
  }

  console.log('\n=== E2E PANEL SCENARIO RESULTS ===');
  console.table(results);

  const failed = results.filter((r) => r.status === 'FAIL');
  if (failed.length > 0) {
    process.exit(1);
  }
}

void main().catch((err) => {
  console.error('E2E fatal error:', err);
  process.exit(1);
});
