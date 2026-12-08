# Contracts between the parts of the project

Node 22, ESM, TypeScript (strict). Shared code lives in `src/shared/`; domain types are in `src/shared/types.ts`.
Backend dependencies are in the root `package.json` (Prisma 6). The frontend has its own `web/package.json`.
Every Lambda is `src/lambdas/<name>/index.ts` with `export async function handler(event)`.

## Time
It is 12:00 for everyone (`now()` in `src/shared/time.ts`); the date is today in Europe/Kyiv.

## Weather provider response (mock)
`src/mocks/weather.ts`: `export function buildProviderResponse(location, date)`; `location` is an item of `LOCATIONS`.
```json
{"provider":"mock-weather","cellId":"..","city":"Київ","date":"YYYY-MM-DD","timezone":"Europe/Kyiv","issuedAt":"ISO",
 "hourly":[{"hour":0,"tempC":18,"condition":"clear|cloudy|rain|hail","precipMm":0,"windMs":3}],
 "alerts":[{"type":"hail","severity":"severe","fromHour":13,"toHour":15,"message":".."}]}
```
24 hourly records. `toHour` is exclusive.
- rain (Kyiv): rain in hours 16–19 (16:00–20:00), no alerts.
- morningRain (Kharkiv): rain in hours 8–10 (08:00–11:00), clear afterwards, no alerts. At 12:00 the rain is over: info advice, no notification.
- hail (Lviv): hail 13:00–15:00, one severe alert.
- sunny (Odesa): no clouds or precipitation; +20 in the morning (8:00), +25 by day (12:00–16:00), +20 in the evening (20:00).

## Database (Prisma)
- `Location`: cellId (PK), slug (unique), city, lat, lng, geom `geography(Point,4326)`
- `User`: id, name, cellId -> Location, pushToken
- `Forecast`: id, cellId, date, data (JSON), hash, updatedAt; unique (cellId, date)
- `Notification`: id, userId, cellId, date, type (`daily`|`urgent`), title, body, dedupeKey (unique),
  status (`queued`|`sent`), createdAt, sentAt, claimedAt

## AWS resources (created by `infra/deploy.ts`)
- S3 `weather-raw`; ObjectCreated with prefix `raw/` -> SQS `parse-queue` (DLQ `parse-dlq`)
- SQS `cells-queue` (`cells-dlq`), `push-queue` (`push-dlq`), `urgent-queue` (`urgent-dlq`)
- maxReceiveCount 2, short visibility timeout; event source mappings use `ReportBatchItemFailures`
  (parse-queue -> parse, cells-queue -> advice, push-queue -> push, urgent-queue -> push)
- EventBridge bus `weather-bus`; rule source=`weather.parse`, detail-type=`ForecastReady` -> `dispatcher`
- Schedules (EventBridge rules, default bus): fetch every 30 min; scheduler every 5 min with `{"type":"scheduled"}`
- Lambdas: fetch, parse, dispatcher, advice, scheduler, push, api
- REST API Gateway with fixed id `weather`, stage `local`, proxy ANY -> api.
  Base URL: `http://localhost:4566/restapis/weather/local/_user_request_`
- Lambda environment: see `src/shared/config.ts`, plus `DATABASE_URL`. `.env` provides ANTHROPIC_API_KEY and CLAUDE_MODEL.
- Web page: `http://localhost:8080`
- After deployment the deployer invokes `fetch` once.

## Messages
- fetch: one object per location, `raw/<date>/<cellId>-<timestamp>.json`. Event `{"corrupt":true}` writes a single broken JSON (DLQ test).
- parse: SQS body is a standard S3 event notification (URL-encoded key; `s3:TestEvent` is ignored).
  Upserts Forecast, then emits `ForecastReady` with detail `{"cellIds":[".."],"date":".."}`.
- dispatcher -> cells-queue: `{"cellIds":[..],"date":".."}` in batches.
- advice: rule-based (no LLM), stored in Redis:
  `{"cellId","date","level":"info|warning|urgent","notify":bool,"title","text","forecastHash","generatedAt"}`
  (texts are in Ukrainian and take "now" into account).
  Rain ahead -> warning, notify; hail/severe -> urgent, notify; clear -> info, no notification.
  For urgent it invokes scheduler with `{"type":"urgent","cellIds":[..],"date":".."}`.
- scheduler: reads advice from the cache and users from the DB, creates Notification rows
  (dedupeKey `userId:date:type`), sends `{"notificationId":n}` to push-queue or urgent-queue.
  A scheduled run also creates missed urgent notifications and re-sends rows still `queued`.
- push: FCM/APNs mock. Claims the row, logs it, sets status `sent`. Idempotent.

## HTTP API (CORS for `http://localhost:8080`)
- `GET /api/locations` -> `{"now":"12:00","date":"..","locations":[{"slug","city","cellId","boundary":[[lat,lng]],"user":{"id","name"},"forecast":{"hourly":[],"alerts":[]}|null,"advice":{..}|null}]}`
- `GET /api/users/:userId/notifications` -> `{"notifications":[{"id","type","title","body","status","date","createdAt","sentAt"}]}` (today, newest first)
- `POST /api/chat` `{"userId":1,"message":".."}` -> `{"answer":"..","source":"claude|mock","context":{"city","now","advice"}}`
- `POST /api/dev/run-pipeline` -> 202 (invokes fetch asynchronously)
- Errors: `{"error":".."}` with 400/404/500. `message` is 1..1000 characters.
