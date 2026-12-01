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
- `apps/api/src/services/clock.ts`: Shared `systemClock` MongoDB-backed clock service (`now()`, `setFixed()`, `jump()`, `reset()`) with a max 1-second local cache.

## Local Development

```bash
npm install
npm run lint
npm test
npm run typecheck
```

## Assumptions

1. **Multi-replica API routing in Docker Compose:** Because `api` runs with `deploy.replicas: ${API_REPLICAS:-2}`, Docker cannot bind a fixed host port directly to each replica container. The `web` Nginx container acts as the reverse proxy and load-balances across `api:4000` via Docker DNS, exposing the web app on host port `3000` and API traffic on host port `4000` (as well as `/api/*` and `/health` on port `3000`).
2. **Clock module caching and precision:** `clock.now()` is asynchronous because it reads the shared `systemClock` document in MongoDB (cached for at most `CLOCK_CACHE_TTL_MS`, capped at `1000ms`), ensuring all API replicas converge within 1 second after `setFixed()`, `jump()`, or `reset()`.
3. **`clock.jump(ms)` behaviour across modes:** Calling `clock.jump(ms)` while in `real` mode switches to `offset` mode with offset `ms`; calling it in `offset` mode adds `ms` to the existing offset; calling it in `fixed` mode advances the fixed timestamp by `ms`.
4. **Strict Date ban:** ESLint (`no-restricted-syntax`) forbids both `Date.now()` and `new Date(...)` everywhere in `apps/api/src` and `apps/web/src` except `apps/api/src/services/clock.ts` and test files.
