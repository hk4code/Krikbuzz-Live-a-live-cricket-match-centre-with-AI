# Architecture — Krikbuzz Live

## System Overview

Single deployed Node service: Express serves `client/dist`, `/api`, and upgrades `/ws` on the same origin.

```mermaid
flowchart LR
  Client["React + Vite PWA (360px mobile-first)"]
  Express["Express HTTP API (/api + client/dist)"]
  WS["Native ws Hub (/ws)"]
  Sim["T20 Simulator (3s loop)"]
  Mongo[("MongoDB Atlas M0")]
  Redis[("Optional Redis (G1)")]
  Gemini["Gemini API (@google/genai)"]

  Client -- "REST / Bearer JWT" --> Express
  Client -- "WS /ws?matchId=demo&since=seq" --> WS
  Sim -- "persist Ball + Match" --> Mongo
  Sim -- "broadcast serialized JSON" --> WS
  Sim -. "40-ball queue batch JSON" .-> Gemini
  Express --> Mongo
  Express -. "ask / moderation (budgeted)" .-> Gemini
  WS -. "pub/sub + leader lock" .-> Redis
  Sim -. "canRunTick() lock" .-> Redis
```

## Data Model & Indexes

| Collection | Key Fields | Indexes & Purpose |
| --- | --- | --- |
| `users` | `email`, `name`, `passwordHash`, `role` (`fan` \| `admin`) | Unique `{ email: 1 }` prevents duplicate signups (`409`). |
| `matches` | `matchId`, `cycle`, `lastSeq`, `teams`, `state` | Unique `{ matchId: 1 }`. `lastSeq` is persisted and never resets across restarts. |
| `balls` | `matchId`, `seq`, `cycle`, `innings`, `over`, `ballInOver`, `isLegal`, `runsOffBat`, `extraRuns`, `extraType`, `totalRuns`, `isWicket`, `commentary`, `createdAt` | Unique `{ matchId: 1, seq: 1 }` for strict monotonic order and duplicate protection. Partial TTL `{ createdAt: 1 }` (`expireAfterSeconds: 21600`, `partialFilterExpression: { matchId: 'demo' }`). |
| `predictions` | `userId`, `matchId`, `cycle`, `innings`, `over`, `bucket`, `status`, `actualRuns`, `points` | Unique `{ userId: 1, matchId: 1, cycle: 1, innings: 1, over: 1 }` enforces one prediction per user per over even under concurrent double-submit races. |
| `chatmessages` | `matchId`, `userId`, `userName`, `text` (HTML-escaped), `createdAt` | `{ matchId: 1, createdAt: -1 }` for fast recent-history loads. |
| `inningssummaries` | `matchId`, `cycle`, `innings`, `totalRuns`, `wickets`, `overs`, `runRate`, `highlights[3]`, `source` | Unique `{ matchId: 1, cycle: 1, innings: 1 }`. |
| `llmquotas` | `key` (`daily:YYYY-MM-DD`), `date`, `totalCount`, `commentaryCount` | Unique `{ key: 1 }`. Persists daily Gemini RPD and commentary caps across restarts. |

## Key Walkthrough Flows

1. **Reconnect replay (`server/ws/hub.js` -> `replayAndFlush`)**
   - Subscribe socket to match room in `_replaying = true` mode **before** querying MongoDB.
   - Buffer any live balls arriving during the DB query in `_replayBuffer`.
   - Send DB balls with `seq > since` in ascending order, updating `_lastSentSeq`.
   - Sort and flush `_replayBuffer`, dropping any `seq <= _lastSentSeq`. Result: zero gaps, zero duplicates, strict order.
2. **Prediction locking (`server/services/predictionScoring.js` -> `isOverOpenForPrediction`)**
   - Overs are 1-indexed. `state.overStarted` flips to `true` on the very first delivery of an over, **including a wide or no-ball**.
   - Unique compound index rejects concurrent double-submits atomically with MongoDB error `11000` -> `409`.
3. **AI stat grounding (`server/routes/ask.js` + `server/services/askFacts.js`)**
   - `computeMatchFacts` aggregates the current cycle directly from `balls`.
   - Common stat queries are answered deterministically by `answerByCode`.
   - Remaining in-scope questions send **only** the JSON facts + untrusted question to `llm.generateText`.
   - `verifyReplyNumbers` rejects any reply containing a number absent from the facts JSON, falling back to `buildSummaryFallback`.

## Trade-offs

- **6-hour TTL index on `demo` balls**: At 1 ball / 3 s, 6 hours = ~7,200 balls (~2–3 MB). Without TTL, an endless demo loop slowly exhausts Atlas M0's 512 MB limit and slows cold replay scans. Trade-off: clients disconnected longer than 6 hours cannot replay balls older than 6 hours and will resume from the oldest retained ball.
- **Single-service deployment**: Eliminates CORS complexity and keeps hosting free on Render, at the cost of coupling HTTP API and WS memory/CPU inside one process.
- **Pre-generated 40-ball queue with batch LLM commentary**: Free-tier Gemini quotas (500 RPD) cannot support 28,800 single-ball LLM calls/day. Pre-simulating up to 40 balls privately in memory (refilling at 20, stopping at innings boundaries, never persisted/exposed until released) lets 1 JSON LLM call annotate 40 balls in the background (capped at 300 commentary calls/day), with per-line number/player validation and template fallback so ticks never block.

## What Breaks First at 100,000 Fans

**Measured baseline (local test run, `tests/ws.test.js`)**:
- 50 concurrent WebSocket clients received 1 broadcast ball in **309–320 ms** (including test harness scheduling + MongoDB write on a single dev laptop).

**Estimated bottlenecks at 100,000 concurrent fans (extrapolated estimates)**:
1. **Single-process WebSocket fanout & OS file descriptors (breaks first)**: 100k open TCP sockets exceed a single Node process's practical RAM (~2–4 GB just for sockets/TLS/buffers) and single-threaded `for (const ws of room)` send loop.
   - *Fix*: Run a fleet of stateless WS gateway pods behind an L4/L7 load balancer, sharding rooms via Redis pub/sub or a dedicated realtime broker (e.g. NATS/Kafka).
2. **Reconnect thundering herd against MongoDB**: If a pod restarts or network blips, 100k clients calling `Ball.find({ matchId, seq: { $gt: since } })` simultaneously will saturate Atlas M0 connections and CPU.
   - *Fix*: Cache the last ~200 balls in memory/Redis ring buffer per pod so 99% of reconnect replays avoid MongoDB entirely; enforce jittered exponential backoff (already implemented in `useMatchSocket.js`).
3. **Leaderboard aggregation & prediction writes**: Running `bulkWrite` + `$group` aggregation on tens of thousands of predictions per over end creates write/CPU spikes.
   - *Fix*: Maintain incremental leaderboard scores in Redis Sorted Sets (`ZINCRBY`) and paginate leaderboard reads.
4. **Redis free-tier command quota**: A 2 s leader lock renewal + 3 s ball publish is ~1.3M+ commands/month per instance before counting fanout or rate limits.
   - *Fix*: Increase lock TTL/renewal interval, batch non-critical updates, and use a paid/dedicated Redis plan for production scale.
