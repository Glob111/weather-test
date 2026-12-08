# Weather advice — local test stand

A weather pipeline on AWS services, emulated locally: it ingests forecasts for four H3 cells, builds advice,
sends notifications, and answers user questions with Claude. The test page UI and the advice texts are in Ukrainian.

## Architecture

```mermaid
flowchart TB
    classDef compute fill:#f9d9ae,stroke:#333,color:#111
    classDef store fill:#bff2bf,stroke:#333,color:#111
    classDef queue fill:#fdeca2,stroke:#333,color:#111
    classDef external fill:#e8ecef,stroke:#333,color:#111,stroke-dasharray:5 4
    classDef urgent fill:#f7caca,stroke:#c33,color:#111

    subgraph ingest["1. Ingest"]
        cron1["EventBridge schedule<br/>every 30 min"]:::compute
        provider["Weather Provider API<br/>(mocked)"]:::external
        fetch["Lambda: fetch"]:::compute
        s3[("S3<br/>raw responses")]:::store
        parseQ["SQS parse-queue"]:::queue
        parseDLQ["Dead Letter Queue"]:::queue
        parse["Lambda: parse"]:::compute
    end

    subgraph advise["2. Advice"]
        bus["EventBridge<br/>event bus"]:::compute
        dispatcher["Lambda: dispatcher"]:::compute
        cellsQ["SQS cells-queue<br/>batches of cells"]:::queue
        advice["Lambda: advice"]:::compute
    end

    db[("RDS PostgreSQL + PostGIS<br/>weather + users")]:::store
    redis[("ElastiCache Redis<br/>advice")]:::store

    subgraph deliver["3. Delivery"]
        cron2["EventBridge schedule<br/>every 5 min"]:::compute
        scheduler["Lambda: scheduler"]:::compute
        pushQ["SQS push-queue"]:::queue
        urgentQ["SQS urgent-queue"]:::urgent
        pushDLQ["Dead Letter Queue"]:::queue
        push["Lambda: push"]:::compute
        fcm["FCM / APNs<br/>(mocked)"]:::external
    end

    subgraph client["4. Client requests"]
        app["Mobile app<br/>(React test page)"]:::external
        gateway["API Gateway"]:::compute
        api["Lambda: api<br/>(Express)"]:::compute
        claude{"Claude"}:::urgent
    end

    cron1 -- "0. time to run" --> fetch
    provider -- "1. weather data" --> fetch
    fetch -- "2a. raw JSON" --> s3
    s3 -- "2b. new file" --> parseQ
    parseQ -- "2c. process" --> parse
    parseQ -. errors .-> parseDLQ
    parse -- "3. clean data" --> db
    parse -. "forecast ready" .-> bus
    bus -. triggers .-> dispatcher
    db -- "4. new forecast" --> dispatcher
    dispatcher -- "5a. batches" --> cellsQ
    cellsQ -- "5b. calculate" --> advice
    advice -- "5c. advice" --> redis
    advice -. "urgent!" .-> scheduler
    redis -- "6. which advice" --> scheduler
    cron2 -. "every 5 min" .-> scheduler
    scheduler <-- "7. recipients + log" --> db
    scheduler -- "8. tasks" --> pushQ
    scheduler -- "urgent tasks" --> urgentQ
    pushQ -- "9. batches" --> push
    urgentQ --> push
    pushQ -. errors .-> pushDLQ
    push -- "10. push" --> fcm
    fcm -- "11. to the phone" --> app

    app <-- "settings / request" --> gateway
    gateway <--> api
    api <-- "read / write" --> db
    api <-- "advice for the screen" --> redis
    api <--> claude
```

`cells-queue` and `urgent-queue` also have their own Dead Letter Queues (omitted to keep the diagram readable).

## Run
Everything starts with one `make` command; `make help` lists them all.
Requirements: Docker Desktop running; Node 22 and `make install` for the checks and Terraform modes;
Terraform for the `tf-*` and `aws-*` commands; Claude Code logged in for the `*-spy` commands.

| Command | What it starts |
|---|---|
| `make up` | Everything locally (backend + test page), deployed to LocalStack by the `deployer` container |
| `make up-spy` | Same, with the chat answered by Claude through the local Claude spy |
| `make tf-local-up` | Backend only, deployed to LocalStack by Terraform |
| `make tf-local-up-spy` | Same, with the Claude spy |
| `make down` | Stops any local mode (and the spy) and deletes the local data |
| `make aws-up` | Real AWS: `terraform apply` + migrations and seed (**never run by us, costs money**) |
| `make aws-destroy` | Deletes the AWS stack |

- Test page: http://localhost:8080 (`up` modes only)
- API: http://localhost:4566/restapis/weather/local/_user_request_/api/locations

Chat answers come from, in this order: the Claude spy (`*-spy` modes), the real Claude API if
`ANTHROPIC_API_KEY` is set in `.env` (see `.env.example`), otherwise a rule-based answer marked `mock`.
The same `mock` answer is returned if the Claude call fails.

## Claude spy
`scripts/claude-spy.ts` is a local stand-in for the Anthropic Messages API. It passes each chat request
to the Claude Code CLI on your machine (`claude -p`, your own Claude Code login), so the chat gets real
Claude answers without an API key. The `api` Lambda code is unchanged: the Anthropic SDK reads
`ANTHROPIC_BASE_URL` from the environment, which the `*-spy` commands set together with a dummy key.

- `make up-spy` / `make tf-local-up-spy` start the spy in the background; `make spy` runs it in the
  foreground with a short line per request; `make spy-stop` (or `make down`) stops it.
- Each request is a fresh headless run with no tools and no MCP servers, in an empty temporary folder,
  with session persistence turned off. The spy keeps nothing on disk.
- Usage counts against your Claude Code plan.
- It checks the app's side of the integration only: the real API key, model name, `effort` and the
  fallback beta are **not** verified.

## Terraform (backend only)
`infra/terraform/` describes the same backend for two targets (`-var target=localstack|aws`, one Terraform
workspace each). The compose `deployer` path (`make up`) stays the default.

Lambda zips are built by `make build-lambdas ARCH=<arm64|x86_64>` (reuses `infra/package-lambda.ts`)
into `build/lambda/<arch>/` (gitignored); the architecture must match the Prisma engine in the zip.

**LocalStack** (`make tf-local-up`): starts localstack, postgres and redis, runs migrations and the seed
(compose `migrate` service), builds the zips, applies Terraform and invokes `fetch`. Names, API id `weather`
and stage `local` match the deployer, so `make e2e` works in both modes. Lambdas get `DATABASE_URL`/`REDIS_URL`
of the compose containers; `ANTHROPIC_API_KEY`, `CLAUDE_MODEL`, `ANTHROPIC_BASE_URL` come from the shell or `.env`.

**AWS** (never applied by us; see "Unverified on AWS"):

| Command | What it does |
|---|---|
| `OFFLINE=1 make aws-plan` | Plan without credentials (fake creds, nothing is called) |
| `make aws-plan` | Plan with your AWS credentials |
| `make aws-apply` | Create or update the stack (asks for confirmation) |
| `make aws-migrate` | Invokes the `weather-migrate` Lambda: SQL migrations (idempotent) + seed |
| `make aws-up` | `aws-apply` + `aws-migrate` |
| `make aws-destroy` | Delete the stack |

Adds a VPC (2 public + 2 private subnets, one NAT gateway, S3 gateway endpoint), security groups,
RDS PostgreSQL 17 (PostGIS via `CREATE EXTENSION`, `sslmode=require`), ElastiCache Redis 7.1 with TLS
(`rediss://`), one IAM role per Lambda, Secrets Manager for the DB password (RDS-managed secret) and the
Claude key (`weather/anthropic-api-key`; set it with `aws secretsmanager put-secret-value`, or pass
`TF_VAR_anthropic_api_key`, which then lands in the state). Lambdas are arm64 and read the secrets at cold start
(`src/shared/secrets.ts`; it does nothing when the ARNs are not set). Outputs: `api_url`, function names,
queue URLs, DB/Redis endpoints, secret ARNs.

Unverified on AWS (only `terraform validate` and an offline `plan` were run):
- the apply itself: RDS/ElastiCache/NAT creation, the RDS engine version string `17`, IAM sufficiency;
- Prisma over TLS to RDS and ioredis TLS to ElastiCache; PostGIS extension creation by the master user;
- the migrate Lambda on RDS (tested only against the compose PostGIS) and Lambda cold start with secrets;
- S3 -> SQS notification permission, EventBridge schedules, API Gateway stage `prod` URL;
- CORS still allows only `http://localhost:8080` and the API has no auth: do not expose it as is.
- The AWS provider is pinned to 6.50.x: later 6.x wait for a REST API status that LocalStack 4.14 does not return.

## Tests
Run `make install` first.

| Command | What it checks |
|---|---|
| `make check` | TypeScript type check + unit tests |
| `make e2e` | End-to-end chain against a running local stack (any local mode) |

Message formats and the HTTP API are described in [CONTRACTS.md](CONTRACTS.md).

## Test data
It is **12:00** for every user; the date is today in Kyiv.

| User ID | City | Weather | Notification |
|---|---|---|---|
| 1 | Kyiv | rain 16:00–20:00 | regular |
| 2 | Lviv | hail 13:00–15:00 | urgent |
| 3 | Odesa | clear, +20 / +25 / +20 | none |
| 4 | Kharkiv | rain 08:00–11:00, already over by 12:00, then clear | none |

Regular notifications appear after the scheduled `scheduler` run, i.e. within 5 minutes.

## Differences from real AWS
- LocalStack 4.14.0 (the last line that needs no auth token).
- PostGIS and Redis containers instead of RDS and ElastiCache.
- EventBridge rules are used for the schedules.
- `src/mocks/weather.ts` replaces the weather provider.
- FCM/APNs are mocked: `push` logs the message and marks it as sent.
- No authentication: the page sends the user ID. Do not expose this stand to a network.

## Out of scope
This is a local prototype that verifies the event chain. It is **not production-ready** and cannot be deployed
to a real AWS account as is. The following is intentionally left out.

Infrastructure and deployment:
- **A verified AWS deployment**: the Terraform `aws` target describes the VPC, NAT, security groups, IAM roles,
  RDS, ElastiCache and Secrets Manager, but it has never been applied (see "Unverified on AWS").
  Locally, containers replace RDS and ElastiCache.
- **CI/CD** and running database migrations as part of a release.
- **CloudFront** for caching user requests: the page calls API Gateway directly.
- **RDS Proxy** for pooling database connections: the Lambdas connect to PostgreSQL directly.
- **Logging and observability** (centralized logs, metrics, tracing, alarms). The code only writes basic console output.

Security:
- **Secrets management locally**: in local modes the Claude key and database credentials are plain environment
  variables (the AWS target reads them from Secrets Manager).
- **Authentication and authorization**: any caller can pass any user ID.
- **Removing the test endpoint** `/api/dev/run-pipeline`, which is open to anyone.
- **Production CORS and API URL**: both are set up for `localhost`.

Mocked behaviour to replace before real use:
- **Time** is fixed at 12:00 by default (`MOCK_NOW`).
- **Weather data** comes from `src/mocks/weather.ts` instead of a real provider.
- **Push delivery** is only logged: no FCM/APNs integration and no device token registration.
- **Time zone** is the same (Europe/Kyiv) for all users.

## Known limitations
- After midnight (Kyiv) the page can stay empty for up to 30 minutes; the pipeline button on the page fixes it.
- A retried older S3 message can overwrite a newer forecast.
- Only one urgent notification per user per day, even if the alert changes.
