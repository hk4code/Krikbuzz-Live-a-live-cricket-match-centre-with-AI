# Krikbuzz Live

Mobile-first real-time T20 cricket match centre built with **React + Vite**, **Node + Express**, **MongoDB Atlas + Mongoose**, **native `ws`**, and **Gemini (`@google/genai`)**. Deployed as a **single origin** service serving `client/dist`, `/api`, and `/ws`.

- **Architecture & trade-offs:** See [ARCHITECTURE.md](./ARCHITECTURE.md)
- **Environment template:** See [.env.example](./.env.example)
- **Live deployment:** https://krikbuzz-zkqa.onrender.com

## Required API & WebSocket Contract

| Method / Protocol | Endpoint | Auth | Response / Notes |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | `{ "status": "ok" }` |
| `POST` | `/api/auth/signup` | Public | `{ email, password, name }` → `{ token, user }` (always creates role `fan`) |
| `POST` | `/api/auth/login` | Public | `{ email, password }` → `{ token, user }` (Bearer JWT) |
| `GET` | `/api/matches` | Public | `{ matches: [...] }` (includes live `demo` match) |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | `{ balls: [...] }` (strictly ascending, `seq > since`) |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | JSON `"type": "ball"` with monotonic integer `seq`; replays missed balls first |
| `POST` | `/api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`); `409` if locked/duplicate |
| `GET` | `/api/matches/:id/leaderboard` | Public | `{ leaderboard: [...] }` (also broadcast live on WS) |
| `POST` | `/api/matches/:id/chat` | Bearer | `{ text }` (5 msg / 10 s → `429`; moderation abuse → `422`) |
| `POST` | `/api/matches/:id/ask` | Public | `{ question }` → `{ "answer": "..." }` (DB-grounded stats) |
| `POST` | `/api/matches/:id/simulate` | Admin | `401` if unauthenticated, `403` for `fan`, advances match for `admin` |

Additional read endpoints used by the UI: `GET /api/matches/:id/predictions/me`, `GET /api/matches/:id/chat`, `GET /api/matches/:id/summaries`.

## Test / Demo Logins

Seeded idempotently on server boot from `ADMIN_*` and `FAN_*` in `.env` (deliberately public throwaway demo credentials — match these exact values in Render Environment Variables):

| Role | Email | Password |
| --- | --- | --- |
| **Admin** | `admin@krikbuzz.demo` | `admin-demo-pass` |
| **Fan** | `fan@krikbuzz.demo` | `fan-demo-pass` |

*(Never reuse real passwords for demo accounts.)*

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   npm --prefix client install
   ```
2. Copy `.env.example` to `.env` and fill in your `MONGODB_URI`, `JWT_SECRET`, `GEMINI_API_KEY`, and demo login values.
3. Build and start (single-server production mode):
   ```bash
   npm run build
   npm start
   ```
4. Open `http://localhost:3000`.

For development with hot reload:
- Backend: `npm run dev`
- Frontend: `npm --prefix client run dev` (proxies `/api` and `/ws` to `http://localhost:3000`)

## Environment Variables (from `.env.example`)

| Variable | Purpose | Default / Example |
| --- | --- | --- |
| `PORT` | HTTP/WS port | `3000` |
| `NODE_ENV` | Runtime mode | `development` / `production` |
| `MONGODB_URI` | MongoDB Atlas M0 or local URI | `mongodb://127.0.0.1:27017/krikbuzz` |
| `JWT_SECRET` | Signing secret for Bearer JWTs | Change in production |
| `JWT_EXPIRES_IN` | Token expiry | `7d` |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | Seeded demo admin account | Matches table above |
| `FAN_EMAIL` / `FAN_PASSWORD` / `FAN_NAME` | Seeded demo fan account | Matches table above |
| `GEMINI_API_KEY` | Google Gemini API key (optional; fallbacks work without it) | Empty disables LLM |
| `GEMINI_MODEL` | Gemini model ID | `gemini-3.5-flash-lite` |
| `LLM_RPM_LIMIT` / `LLM_RPD_LIMIT` | Per-minute / per-day call budgets (persisted in MongoDB) | `12` / `450` |
| `LLM_COMMENTARY_RPD_LIMIT` | Daily cap for commentary batch calls | `300` |
| `LLM_BATCH_TIMEOUT_MS` | Timeout for background batch commentary | `20000` |
| `BALL_INTERVAL_MS` | Demo simulator interval | `3000` |
| `BALL_QUEUE_SIZE` / `BALL_QUEUE_REFILL_AT` | Private lookahead queue size / refill threshold | `40` / `20` |
| `REDIS_URL` | Optional Redis URL for G1 multi-instance scaling | Empty (in-process) |

## Testing

```bash
# Full local verification (Vitest + Supertest + mongodb-memory-server)
npm run test:verify

# Black-box subset against a deployed live URL (run from your machine)
BASE_URL=https://<your-render-service>.onrender.com npm run test:verify
```

## Feature Status

| ID | Feature | Local Status | Live Status |
| --- | --- | --- | --- |
| **M1** | Auth & roles (`fan`/`admin`, forced `fan` signup, rate limit) | Pass (`tests/auth.test.js`, 6/6) | Pending deploy |
| **M2** | Live feed, cricket math, monotonic `seq`, 6 h TTL | Pass (`cricketRules` 6/6, `matches` 4/4) | Pending deploy |
| **M3** | WebSocket fan-out (50 clients < 1 s) & reconnect replay | Pass (`tests/ws.test.js`, 3/3; 302–356 ms) | Pending deploy |
| **M4** | Predictions (lock on 1st ball/extra, race-safe, 10/3/0, leaderboard) | Pass (`predictionScoring` 3/3, `predictions` 5/5) | Pending deploy |
| **M5** | Fan chat (5/10 s `429`, EN/HI/Hinglish + LLM mod `422`, escaped) | Pass (`tests/chat.test.js`, 5/5) | Pending deploy |
| **M6** | AI batch commentary (40-ball private queue, 300 RPD cap) & grounded `ask` | Pass (`ballQueue` 5/5, `ai` 4/4, `auditFixes` 9/9) | Pending deploy |
| **M7** | Mobile-first UI (360 px), `aria-live`, keyboard tabs, error/reconnect | Pass (`npm run build` + `GET /` `200 OK`) | Pending deploy |
| **G1** | Optional Redis pub/sub & renewable leader lock | Pass in-process (`tests/g1.test.js`, 2/2) | Not run (no Redis) |
| **G2** | Innings summary (3 grounded highlights) | Pass (`tests/g2.test.js`, 1/1) | Pending deploy |
| **Bonus** | Offline PWA scorecard (`GET /api/matches` only, offline banner) | Pass (`sw.js` & manifest verified) | Pending deploy |

## AI Usage Log

- **Development assistance:** Built step by step with Antigravity (AI coding assistant) against `SPEC.md`, running automated verification after every step.
- **Runtime AI (`@google/genai`, isolated in `server/services/llm.js`):**
  - Default model: `gemini-3.5-flash-lite` with timeout, RPM/RPD budgets persisted in MongoDB (`LlmQuota`), 25% reserve quota for `ask`/`moderation`, `300` RPD cap on commentary, and `429` cooldown.
  - **Commentary:** Private in-memory 40-ball lookahead queue (refilled in background at 20, discarded on restart/admin simulate/innings change) requests 1 batch JSON LLM call (20 s timeout) only when viewers are connected; each line is validated for numbers and player names with deterministic template fallback per ball, never blocking ticks.
  - **Moderation:** Local EN/HI/Hinglish blocklist runs first, then optional LLM check (1.5 s timeout, falls back to local).
  - **Ask:** Common questions answered by code from MongoDB facts; remaining in-scope questions send only JSON facts + untrusted question to Gemini, and `verifyReplyNumbers` rejects any number absent from those facts.
  - **Innings summary (G2):** Optional LLM polish on 3 stored-stat highlights with template fallback.

## Known Limits

- Render Free Web Service sleeps after 15 idle minutes unless pinged on `GET /api/health` (recommended: every 5–7 minutes until 31 Jan).
- G1 multi-process failover was verified using the in-process adapter only (no live Redis instance configured here).
- In-memory chat/auth/ask rate limits reset on process restart when `REDIS_URL` is empty (daily LLM quota counters are persisted in MongoDB).
- Demo balls older than 6 hours are automatically deleted by a MongoDB TTL index to keep Atlas M0 storage bounded.
