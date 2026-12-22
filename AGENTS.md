# Voxa agent guide

> Last Updated: 2026-12-22

> **Repository boundary:** operational detail (platform identifiers, operator procedures, break-glass steps) and commercial research (pricing, competitor benchmarks, outreach) live in MADFAM's private operations repository; this public repo holds only public-safe context, per MADFAM's repo-boundary contract.

Canonical instructions for any LLM agent (Claude, Codex, Cursor, …) working in
this repository; `CLAUDE.md` is only a pointer here. Human overview:
[README.md](./README.md). What ships today, with status and evidence:
[docs/capabilities.md](./docs/capabilities.md). Accessibility statement:
[docs/accessibility.md](./docs/accessibility.md). Compact index for LLMs:
[llms.txt](./llms.txt).

**Augmentative & alternative communication.** A Spanish-first communication board that turns direct touch, switch scanning or pointer dwell into speech with the device voice you choose (es-MX first); core boards in 24, 36 and 60 cells on one stable motor plan, offline use after the first visit, and Open Board Format (OBF/OBZ) exchange — at home, in therapy, and in class.

The code: a Next.js board app, an Expo mobile app and a Hono sync/AI API, in
one pnpm + Turborepo monorepo. This repository is **public**: never commit secrets,
internal hostnames, cluster or database identifiers, or user data, and keep
fixtures free of real names and health information.

## Layout

| Path                            | What it is                                                                                                                          |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api`                      | `@voxa/api` — Hono on Node 22: boards, sync (REST + WebSocket), media, activation events, AI, billing. Drizzle ORM on postgres-js.  |
| `apps/web`                      | `@voxa/web` — Next.js 15 board UI, editor and settings (standalone output).                                                         |
| `apps/mobile`                   | `@voxa/mobile` — Expo SDK 57 communicator app (EAS builds).                                                                         |
| `packages/*`                    | `core` (domain model), `obf` (Open Board Format), `import-adapters`, `vocabulary`, `symbols`, `sync`, `access`, `ai`, `i18n`, `ui`, `clinical-review` (the reviewer's packet; never shipped). |
| `e2e`                           | Playwright smoke, accessibility (axe), browser workflow and staging specs.                                                          |
| `scripts/`                      | `run-unit-tests.mjs` (test discovery), `guards/` (repository guards), `launch/` (deploy smokes), `mobile/` (EAS checks).             |
| `fixtures/`                     | Synthetic OBF/OBZ files and soak fixtures (no real names or health data).                                                           |
| `apps/api/drizzle/migrations`   | SQL migrations, `meta/_journal.json` and their snapshots (`0000`–`0010`).                                                           |
| `k8s/production`, `k8s/staging` | Kustomize manifests (digest-pinned images).                                                                                         |
| `enclii.yaml`                   | Enclii network and status declarations.                                                                                             |
| `docs/`                         | Architecture, data model, auth, deploy, ops, launch and legal docs.                                                                 |

## Commands

Node 22 (`engines.node >= 22`) and pnpm 9 through Corepack.

```bash
corepack enable && pnpm install --frozen-lockfile
pnpm dev:api                                   # API on :4000 (file store unless DATABASE_URL is set)
pnpm dev:web                                   # web on :3000
pnpm guards && pnpm test:guards                # repository guards and their tests (CI runs them first)
pnpm turbo typecheck                           # what CI runs (mobile and e2e included)
pnpm test                                      # every package except e2e (turbo builds deps first)
pnpm --filter @voxa/api test                   # API suite only (build the workspace packages first)
pnpm build
```

## Tests

- Test files are **discovered, never listed**. Every package's `test` script
  is `node ../../scripts/run-unit-tests.mjs` (the API adds
  `--import ./src/test-support/isolated-data-dir.ts`): it finds every
  `*.test.{ts,tsx,mts,cts,js,mjs}` under the package's `src/` (skipping
  `node_modules` and build output) and runs them with
  `node --import tsx --test`. A new test file runs as soon as it exists; do
  not add file names to `package.json`. To keep a file out of the unit job,
  add it to `EXCLUDED` in `scripts/run-unit-tests.mjs` with the reason (empty
  today: Postgres suites skip themselves, browser specs live in `e2e/`). The
  test-discovery guard fails if a tracked test does not run or if a file the
  old hand-written lists ran (`scripts/guards/fixtures/unit-tests-before-discovery.txt`)
  is no longer discovered; when you rename or delete one of those tests,
  edit that file in the same change. `pnpm test:guards` runs the guards' own
  tests (`scripts/**/*.test.mjs`, plain Node).
- `node --test` runs each file in its own process, in parallel. The API suite
  also preloads `apps/api/src/test-support/isolated-data-dir.ts`, which gives
  every test process its own temporary `VOXA_DATA_DIR`, so test files never
  share the file store. `src/store/file-board-store.test.ts` guards that
  wiring. Never point tests at `apps/api/data/`.
- The API's `*.pg.test.ts` files (discovered by name like every other test;
  boards, media, consents, the legacy purge, WebSocket tickets and settings
  sync have one today) run against a real PostgreSQL when
  `VOXA_TEST_DATABASE_URL` is set (they migrate and write there, so use a
  throwaway database; ids are unique per run because the files share it) and
  skip themselves otherwise. `src/ws/sync-hub.redis.test.ts` also needs
  `VOXA_TEST_REDIS_URL`: it starts two API processes on that database and
  Redis and proves cross-replica delivery and global presence. CI provides
  `postgres:16` and `redis:7` service containers; `turbo.json` passes both
  variables and `CI` through. The runner checks these suites before any test
  starts (`SERVICE_SUITES` in `scripts/run-unit-tests.mjs`, by file name:
  `*.pg.test.*`, `*.redis.test.*`): locally it prints which suites skip and
  why; with `CI` set, an unset variable fails the run (a skipped suite is not
  a pass); and a set variable whose host refuses a TCP connection fails the
  run everywhere. A new PostgreSQL or Redis suite only needs the file name.
- CI (`.github/workflows/ci.yml`, on pushes and PRs to `main`): the
  repository guards (`pnpm guards`, `pnpm test:guards`; see [Guards](#guards)),
  typecheck, `pnpm test`, the Drizzle drift step (`drizzle-kit generate` must produce no
  changes), the EAS config check, `pnpm build`, then an axe job against the
  built web app, which also runs `pnpm test:e2e:offline`
  (`e2e/specs/offline-media.spec.ts`: offline reload of `/app`, uploaded
  photo, visible GLP video, spoken fallback; it starts the built API itself
  with a file store and a test JWKS) and `pnpm test:e2e:access`
  (`e2e/specs/access-methods.spec.ts`, same local API: tap-only button moves
  in a `hasTouch` browser, keyboard move commands, the admin motor-plan
  override, a refused 422 save leaving the queue) and `pnpm test:e2e:voices`
  (`e2e/specs/voice-choice.spec.ts`, no API: a stubbed `speechSynthesis`
  proves a button press, "Speak" and a prediction chip speak with the chosen
  `voiceURI`, rate, pitch, volume and the board's `lang`; axe on the Voice
  settings section in a light and a dark theme; with
  `e2e/specs/scan-pause.spec.ts`: switch scanning resumes after speech when
  the engine never fires `end`, and after a recorded clip that never plays,
  whose text is then spoken) and `pnpm test:e2e:first-run`
  (`e2e/specs/first-run.spec.ts`, same local API as the offline spec: a new
  user picks switch scanning, 36 cells and a voice and lands on a 36-cell
  es-MX board with scanning on; a returning user and `/demo` never see the
  setup; a 402 offers the existing board; axe on every step in a light and a
  dark theme) and `pnpm test:e2e:session`
  (`e2e/specs/session-account.spec.ts`: real encrypted Auth.js sessions, no
  token in `/api/auth/session` or the cookie, sign-out, both account
  switches, purged local data, the sign-in page under axe) and
  `pnpm test:e2e:live` (`e2e/specs/live-sync.spec.ts`: two signed-in
  browsers go Live over ticketed sockets; a reused ticket and
  `?accessToken=` are refused) and `pnpm test:e2e:settings-sync`
  (`e2e/specs/settings-sync.spec.ts`, same local API: two browser contexts as
  one user with the `settings_sync` consent on, a scan speed changed in one
  appears in the other after a reload; with the consent off no request
  reaches `/v1/me/settings`; axe on the section). `pnpm test:e2e:a11y` also
  runs `e2e/specs/demo-cta.spec.ts` (20 taps on `/demo`, 20 utterances, no
  dialog, the call to action below the board). The axe job scans `/app`
  in all four board themes and, in Spanish (the default, unprefixed locale),
  the landing, `/demo`, `/app` and its settings panel; both fail on serious
  or critical violations. The standalone server binds `HOSTNAME=0.0.0.0` as
  in production: bound to `127.0.0.1`, Next hands middleware a `localhost`
  request URL and every unprefixed Spanish path redirects to itself. It runs
  with `AUTH_PUBLIC_HOSTS` = loopback plus every host the k8s web manifests
  allow-list, and `e2e/specs/auth-public-origin.spec.ts` (in `test:e2e:a11y`)
  and `scripts/launch/verify-auth-public-origin.sh` prove the Auth.js URLs
  stay on each of those hosts.
- Playwright: `pnpm test:e2e:smoke`, `pnpm test:e2e:a11y`,
  `pnpm test:e2e:offline`, `pnpm test:e2e:access`, `pnpm test:e2e:voices`,
  `pnpm test:e2e:first-run`, `pnpm test:e2e:session`, `pnpm test:e2e:live`,
  `pnpm test:e2e:settings-sync`, `pnpm test:e2e:sharing`, `pnpm test:e2e:delete-data`,
  `pnpm --filter @voxa/e2e test:import`,
  `pnpm test:e2e:staging`, `pnpm test:e2e:staging:signed-in` (the five
  signed-in specs, one worker; the daily smoke runs it). Authenticated specs skip themselves without
  `JANUA_TEST_EMAIL`/`JANUA_TEST_PASSWORD` (or `VOXA_TEST_ACCESS_TOKEN`).
  `/app` renders in Spanish by default: match catalog-backed labels with
  `ui('<namespace.key>')` from `e2e/helpers/i18n.ts`, never an English string.
  `pnpm --filter @voxa/e2e typecheck` type-checks the specs.

## Invariants (do not break)

1. **Migration journal.** The migrator applies only files listed in
   `drizzle/migrations/meta/_journal.json`, and `db:generate` diffs against
   the newest snapshot. Add migrations with
   `pnpm --filter @voxa/api db:generate`; a hand-written file needs a journal
   entry with a larger `when` and a matching snapshot. `src/db/migrations-journal.test.ts` and the
   CI drift step enforce this. The API applies migrations at startup.
2. **One database pool per process.** `getSharedDb()` in
   `src/db/client.ts` is the only pool on request paths (board store, media
   store, `POST /v1/events/activations`, the readiness ping). Default size 5
   (`DATABASE_POOL_MAX`); migrations use their own `max: 1` client that is
   closed afterwards; `closeSharedDb()` runs on `SIGTERM`/`SIGINT`, after
   the HTTP server has drained (`src/lib/graceful-shutdown.ts`). The
   Postgres server is shared under a fixed connection limit and the API
   connects directly (no pooler): see
   [docs/deploy/ENCLII.md](./docs/deploy/ENCLII.md#connection-budget-contract).
   Never call `createDb()` per request.
3. **Startup retry is connection-level only.** `src/db/startup-retry.ts`
   retries `ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `ENOTFOUND` and
   `EAI_AGAIN` on the startup migration for `DATABASE_STARTUP_RETRY_MS`
   (default 30 s), logs the code only, then fails as before. SQL and
   migration errors are never retried. Migrations run under a session
   advisory lock (`MIGRATION_LOCK_KEY`), so concurrent starts do not race.
4. **No query parameters in responses or logs.** Since drizzle-orm 0.44 a
   `DrizzleQueryError` carries the SQL and its bound parameters (board
   content, user ids, media bytes). `src/lib/db-errors.ts` (`unwrapDbError`,
   `errorMessage`) and `app.onError` strip them; use them for any error that
   reaches a response body or a log line. Tested in
   `src/lib/db-errors.test.ts`.
5. **Atomic file store, never in production.** Without `DATABASE_URL` the API
   keeps boards in `boards.json` under `VOXA_DATA_DIR` (default `./data`) and
   replaces it with temp file + `fsync` + `rename`. Do not reintroduce
   in-place writes. With `NODE_ENV=production` and no `DATABASE_URL` the API
   exits 1 at startup, and `/health/ready` answers 503 on the file store in
   production (`src/store/fail-closed.test.ts`).
6. **Next image optimizer off.** `apps/web/next.config.ts` sets
   `images.unoptimized: true` with `remotePatterns: []`, so `/_next/image`
   answers 404 (GHSA-2xp9-vwfh-vxw4 defence in depth). Nothing imports
   `next/image`; pictograms are plain `<img>` tags loaded straight from their
   URLs. Enforced by `apps/web/src/next-config.test.ts`, by the CI a11y job
   against the built standalone server and by
   `scripts/launch/verify-prod-image-optimizer.sh` after each production web
   deploy. Re-enabling the optimizer or adding a remote origin means changing
   the config, the test and this entry together, with exact origins only.
7. **Consent is a server-side record.** `src/lib/consents.ts` holds one
   record per user and purpose (`ai_processing`, `usage_analytics`,
   `utterance_text`, `settings_sync`); `GET/PUT /v1/consents` act on the
   signed-in user only.
   Predictions need `ai_processing`, activations need `usage_analytics` and
   store counts only; `speech_text` is written only with `utterance_text`
   from an organization in `VOXA_UTTERANCE_TEXT_DPA_ORG_IDS` (empty by
   default) and cleared after 90 days by `src/lib/utterance-retention.ts`.
   `GET/PUT /v1/me/settings` need `settings_sync`, and revoking it deletes
   the stored settings (`src/lib/user-settings.ts`).
   Never gate on a request header again, and never store activation text
   outside that path. Tested in `src/routes/consents.routes.test.ts`,
   `src/routes/events.routes.test.ts`, `src/routes/consent.pg.test.ts` and
   `src/routes/me-settings.routes.test.ts`.
8. **Entitlements come only from the verified Janua claim.** Plan limits
   (`maxBoardCount`, `maxTeamEditors`) resolve from `voxa_tier` through
   `src/lib/entitlement.ts` and fail safe to `free`. What each plan includes is
   one table, `VOXA_PLANS` in `packages/core/src/plans.ts`, read by the API, the
   landing and Settings; list there only what a plan really changes. Do not add a pull from the
   billing system, a request header or a body field that sets the tier.
   Tested in `src/lib/entitlement.test.ts` and
   `src/routes/entitlement.routes.test.ts` (real RS256 tokens).
9. **Model predictions go only through Selva, as `restricted`.** Text
   predictions call no model vendor directly. With `SELVA_ENABLED=true`,
   `src/lib/selva.ts` sends the current partial utterance (last 200
   characters, nothing else) to Selva's `/v1/chat/completions` with
   `X-Sensitivity: restricted` and a Janua `client_credentials` token cached
   until 60 s before expiry. Any failure (unset configuration, token error,
   HTTP error including Selva's 503 when it has no local model, timeout,
   malformed answer) answers 200 from the local predictor with
   `source: "local"`. It runs only after the `ai_processing` consent check,
   and logs carry reason codes, never utterance text or tokens. The local
   predictor (`packages/ai`) has English and Spanish continuation tables,
   selected by the board locale; the Spanish table awaits review by a
   credentialed speech-language pathologist. Tested in
   `src/lib/selva.test.ts`, `src/routes/ai.routes.test.ts` and
   `packages/ai/src/predict.test.ts`.
10. **Service worker and media.** `apps/web/public/sw.js` is plain JavaScript
    (`node --check` must pass; browsers do not run TypeScript there). It caches
    the `/app` shell, `/_next/static`, icons and `/symbols`, and never caches
    `/api/*` or any other origin: its caches are shared by every user of the
    browser. Uploaded media is loaded through the same-origin proxy
    `/api/media/:id`, which adds no access rule of its own (the API's
    `canAccessBoard` decides). Tested in `apps/web/src/service-worker.test.ts`,
    `apps/web/src/lib/media-proxy.test.ts` and `apps/api/src/routes/media-access.routes.test.ts`.
11. **Imports create new boards; OBF is the spec.** `POST /v1/boards/import/:format`
    turns a file into NEW boards owned by the caller (counted against the plan
    limit) and never writes into an existing board; the old
    `POST /v1/boards/:id/import/*` answers 410. Do not reintroduce an import that
    replaces a board or passes `forceMotorPlanning`. `@voxa/obf` writes spec
    OBF 0.1 (`open-board-0.1`, 2-D `grid.order`, `images[]`/`sounds[]`,
    `load_board{}`, `rgb()` colours) with Voxa-only data as `ext_voxa_*`; it
    reads spec files and the old Voxa dialect. Archives go through `safeUnzip`
    (zip-slip, symlinks, entry count, sizes, compression ratio → 400). Embedded
    media is stored through the media store for the new board; remote picture
    URLs are never fetched (only the vendored Mulberry set is kept). Grid 3,
    Snap and TouchChat imports are beta (one page, words only) and say so in
    the UI and public copy. Tested in `packages/obf/src/*.test.ts` (schemas in
    `packages/obf/schema/`), `apps/api/src/routes/import.routes.test.ts`,
    `apps/api/src/store/board-import.test.ts` and the browser spec
    `e2e/specs/board-import.spec.ts` (`pnpm --filter @voxa/e2e test:import`,
    run in the CI a11y job like `test:offline`).
12. **One speech path, device voices only.** Every utterance in the web app
    (button speech, "Speak", prediction chips, the keyboard, scan cues, the
    spoken fallback for recorded media, the public demo) is built by
    `buildUtterance` in `apps/web/src/lib/play-button-speech.ts`: `lang` is
    the board's speech locale, the voice is the device-local choice for that
    locale (else the best ranked installed voice,
    `apps/web/src/lib/speech-voices.ts`), and rate, pitch and volume come from
    the communicator settings. Never call `speechSynthesis.speak` elsewhere.
    Voice quality labels come only from the voice's name and `localService`;
    the "higher voice" preset is an approximation, never called a child
    voice. Licensed or cloud voices are an open owner decision. Tested in
    `apps/web/src/lib/speech-voices.test.ts`,
    `apps/web/src/lib/play-button-speech.test.ts` and
    `e2e/specs/voice-choice.spec.ts`.
13. **Board writes are compare-and-set; reads are scoped.** The PostgreSQL
    store reads one board by id, applies the change, and updates the row only
    `WHERE id = $1 AND version = $2`, with the sync event in the same
    transaction: of two writers on one version exactly one wins and the other
    gets 409 `VERSION_CONFLICT` with `currentVersion` (a PUT without
    `expectedVersion` retries up to three times). The motor-planning 422 is
    unchanged, and the server enforces the override: `forceMotorPlanning: true`
    is honoured only for a `voxa:admin` of the board's organization
    (`canOverrideMotorPlanning`); anyone else gets 403
    `MOTOR_PLANNING_OVERRIDE_FORBIDDEN` and nothing is saved, while an explicit
    `locked: false` in the same save still unlocks and moves
    (`src/routes/motor-planning-override.routes.test.ts`). Every content field of a `Board` is persisted, including
    `layout` and `display` (columns since migration 0007; before it the
    PostgreSQL store dropped them while the file store kept them).
    `listBoardsForActor` filters in SQL with the `canAccessBoard`
    rule, `countBoardsOwnedBy` uses `count(*)`, events are trimmed per board in
    one statement. Never load every board (`select … from boards` without a
    `WHERE`) on a request path. Tested in `src/store/pg-board-store.pg.test.ts`
    (a test-only SQL observer in `src/db/client.ts` sees query text, never
    parameters).
14. **Request limits and media checks.** On `/v1/*`, in memory per replica
    with pruned, bounded buckets (`src/middleware/rate-limit.ts`). The web
    server proxies browser calls, so every user can arrive from one address:
    **authenticated traffic is never limited per address.** A per-address
    limit (`CF-Connecting-IP`, else the socket peer; never `X-Forwarded-For`)
    counts only requests without a bearer token (`RATE_LIMIT_IP_PER_MINUTE`,
    600); a per-address failure limit counts 401s and answers 429 past
    `RATE_LIMIT_AUTH_FAILURES_PER_MINUTE` (60), never to a token that
    verifies; per verified user, `GET /v1/media/:id` has its own budget
    (`RATE_LIMIT_MEDIA_PER_MINUTE`, 600) and everything else shares
    `RATE_LIMIT_PER_MINUTE` (300: a signed-in selection costs about three
    requests, two predictions and one activation). Body ceilings (`src/middleware/body-limit.ts`:
    1 MB JSON, media uploads at their maximum plus 1 MB, an outer 51 MB
    ceiling on `POST /v1/boards/import/:format`, whose own 30 MB limit answers
    400 `ARCHIVE_TOO_LARGE`) answer 413 `PAYLOAD_TOO_LARGE` without buffering past the limit. Uploads
    must match their declared type by magic bytes (`src/lib/media-sniff.ts`,
    415 `MEDIA_TYPE_MISMATCH`), count against `MEDIA_QUOTA_BYTES_PER_USER`
    (default 500 MB, 413 `MEDIA_QUOTA_EXCEEDED`, summed from `size_bytes`
    under a per-user advisory lock), and are served with `nosniff` and
    `Content-Disposition: inline`. Tested in `src/middleware/rate-limit.test.ts`
    (5 users × 150 requests from one address: no 429; the 61st bad token from
    one address: 429; 300 media reads by one user: no 429),
    `src/middleware/body-limit.test.ts` and
    `src/routes/media-hardening.routes.test.ts`.
15. **Co-editing across replicas needs Redis, and degrades loudly.** With
    `REDIS_URL` reachable the sync hub relays board events between replicas and
    counts presence globally (`syncHub: "redis"`). Without it, or with Redis
    down, it serves locally, keeps reconnecting, and `/health/ready` stays 200
    with a `syncHubWarning`; Redis never blocks startup or readiness. Tested in
    `src/ws/sync-hub.test.ts` and `src/ws/sync-hub.redis.test.ts`.
16. **Core sizes keep one motor plan.** The `core-24` (4×6), `core-36` (6×6)
    and `core-60` (6×10) templates come from ONE ordered core list per
    locale (`packages/core/src/core-grid-sizes.ts`) laid along a fixed growth
    order, and each size is the top-left block of the next: a smaller board
    is exactly the part of a larger one inside its block, so growing never
    moves a word the user learned (same row and column, same label). Only
    word-bank words, Fitzgerald part of speech kept, Mulberry symbol from the
    allow-map or label-only, no duplicate label in any locale. The vocabulary
    is pending clinical review: the template metadata says
    `vocabularyReview: "pending-clinical-review"` and the UI says so where a
    template is chosen; never claim a review that has not happened (R89).
    Changing the order or the sizes means keeping the rule, which
    `packages/core/src/core-grid-sizes.test.ts` checks for every locale and
    size. The first-run setup (`apps/web/src/components/first-run-setup.tsx`)
    builds the first board from these templates; it shows once per user and
    device on `/app` for a signed-in user with no board (never `/app/edit` or
    `/demo`), writes the existing communicator settings, and offers an
    existing board instead of a second one (no 402 dead end). Tested in
    `apps/web/src/lib/first-run.test.ts` and `e2e/specs/first-run.spec.ts`.
17. **No token in page JavaScript.** The web signs in with Auth.js and the
    Janua OIDC provider (`apps/web/src/auth.ts`); the session is an encrypted
    httpOnly cookie (`AUTH_SECRET`, never the Janua client secret) holding
    Janua's tokens. `GET /api/auth/session` returns identity and role only.
    Browser code calls the API only through the same-origin proxy
    `/api/v1/*` (`src/lib/api-proxy.ts`: plain `/v1/` paths, same-origin writes,
    no cookie forwarded) or `/api/media/:id`; never `NEXT_PUBLIC_API_URL`
    directly with a bearer. The WebSocket opens with a single-use ticket
    (`POST /v1/ws-ticket`, `ws_tickets` table; never `?accessToken=`) and closes
    at the token's `exp`. Sign-out is `POST /auth/signout` with RP-initiated
    logout; account switching uses `prompt=select_account` / `prompt=login`;
    both purge the account's local data, and queued offline saves are sent
    only for the account that made them. Tested in
    `apps/web/src/lib/auth-session.test.ts`, `api-proxy.test.ts`,
    `sign-out.test.ts`, `account-switch.test.ts`, `account-data.test.ts`,
    `pending-board-save.test.ts`, `apps/api/src/lib/ws-auth.test.ts` and
    `apps/api/src/routes/ws-ticket.routes.test.ts` / `ws-ticket.pg.test.ts`.
18. **Settings sync is opt-in, allow-listed and per user.** The
    communicator settings follow the user between devices only with the
    `settings_sync` consent (access settings can reveal a disability).
    `GET/PUT /v1/me/settings` act on the signed-in user only (no route names
    another user), accept only the fields and values of
    `SYNCED_SETTING_RULES` (`packages/core/src/synced-settings.ts`; never
    arbitrary JSON, never the device's chosen voice), cap the body at 16 KB,
    and write compare-and-set on `version` (stale → 409 with the current
    document). Revoking the consent deletes the stored copy. The web app is
    local first (`apps/web/src/lib/settings-sync.ts`): it merges per field
    (newer change wins), pushes after a pause, queues offline, never blocks
    the communicator, and sends nothing to `/v1/me/settings` while the
    consent is off. Tested in `src/routes/me-settings.routes.test.ts`,
    `src/routes/me-settings.pg.test.ts`, `apps/web/src/lib/settings-sync.test.ts`
    and `e2e/specs/settings-sync.spec.ts`.
19. **Sign-in stays on the public host the browser used.** One web
    deployment serves the landing and the app host, and the PKCE, state,
    nonce and session cookies are host-scoped. The exported Auth.js handlers
    (`apps/web/src/auth.ts`) rebuild each request's URL from the forwarded
    host, and only for a host in `AUTH_PUBLIC_HOSTS`
    (`apps/web/src/lib/public-origin.ts`); sign-out, the proxy's same-origin
    check and the sign-in server actions follow the same list. Never set
    `AUTH_URL` in the manifests (one origin cannot serve both hosts) and never
    build an Auth.js or redirect URL from `request.url` (behind the tunnel it
    is `0.0.0.0:3000`). A new web host goes into `AUTH_PUBLIC_HOSTS`, the
    deploy smoke's host list and the Janua client's redirect URIs together
    ([docs/auth/JANUA.md](./docs/auth/JANUA.md#sign-in-stays-on-the-host-the-browser-used)).
    Tested in `apps/web/src/lib/public-origin.test.ts`,
    `e2e/specs/auth-public-origin.spec.ts`,
    `scripts/launch/verify-auth-public-origin.sh` (strict, after every web
    deploy and in the axe job) and `scripts/launch/deploy-contract.test.mjs`
    (no `AUTH_URL` in a web manifest; smoke hosts equal manifest hosts).
20. **Replica counts in git are intent; the operator scales live.**
    `k8s/production` sets web 2 and API 2 with `minAvailable: 1` budgets, but
    the Argo CD app `voxa-services` ignores `/spec/replicas`
    (`RespectIgnoreDifferences=true`), so a `replicas:` change merges, reports
    Synced and changes nothing live. The platform operator runs
    `kubectl -n voxa scale deploy/<name> --replicas=N` and verifies
    `kubectl get deploy` (spec and available), never an HTTP check alone.
    Keep every budget's `minAvailable` below its Deployment's `replicas`.
    Tested in `scripts/launch/deploy-contract.test.mjs` (git side only);
    operator detail in
    [docs/deploy/ENCLII.md](./docs/deploy/ENCLII.md#replica-counts-git-records-intent-the-operator-scales-live).

21. **Sharing a board is a link, a role and nothing else.** `board_members` and
    `board_invites` (`apps/api/src/lib/board-sharing.ts`) let whoever manages a
    board (owner, or editor/admin of its organization) share it as `editor` or
    `communicator`. The link's secret works once, for seven days, is stored only
    as a hash, lives in the URL fragment (`/join#…`) and travels in a request
    body, never in a path or query string. Voxa sends nothing. Members are
    named by the label the person who shared wrote, and a board's answers carry
    `ownerUserId` and `orgId` only for people who manage it (`visibleBoard` in
    `routes/boards.ts`); live events still carry the opaque id of who changed the
    board, which a client needs to skip its own. Editors count against `team:N`
    once per person across the owner's boards, checked when a link is made and
    again when it is used, under a per-owner advisory lock; people who only use a
    board never count, and a smaller plan later takes nobody away. A link opened
    by someone who already has the board that way is not used up. Members never
    manage: every route asks `resolveBoardAccess`, never `canEditBoard` directly.
    Ending sharing, or deleting the board, closes the live connections at once
    (every replica with Redis) and otherwise within a minute, because each
    connection asks again (`src/ws/access-watch.ts`). The person's device then
    forgets its copy and queued save, but only on the API's own refusal
    (`BOARD_FORBIDDEN`, `BOARD_NOT_FOUND`) of a board shared with that account
    (`isBoardAccessEnded` in `@voxa/sync`): offline, an expired sign-in, a server
    error, or a refusal of the account's own or its organization's board keeps
    the copy, because it may be how someone speaks. Boards that a shared board's
    buttons open are shared one by one. Tested by one list of cases on both
    stores (`src/test-support/board-sharing-cases.ts`), `src/ws/*.test.ts`,
    `packages/sync/src/*.test.ts` and `e2e/specs/board-sharing.spec.ts`.

22. **Prices and the buy button come from the billing service.** The landing
    reads Voxa's prices from the public billing catalogue and asks it whether a
    plan can be bought now (`apps/web/src/lib/plan-offers.ts`); the page never
    waits for it and shows the committed copy
    (`apps/web/src/lib/catalogue-snapshot.ts`) until it answers. Never type a
    price or a checkout switch here. When a plan is not on sale, or the billing
    service does not answer, the button goes to the discovery call. After a
    purchase, Settings renews the session's token early
    (`POST /api/auth/session`, which reads nothing the page sends), because the
    plan travels in the token. Tested in `apps/web/src/lib/plan-offers.test.ts`
    and `auth-session.test.ts`; `scripts/launch/verify-prod-prices.mjs` checks
    production daily.

23. **A person can delete everything about them, from Settings, at once.**
    `DELETE /v1/me/data` (`apps/api/src/lib/personal-data.ts`) deletes the
    person's own boards and all that hangs from them, their consents and trail,
    their synced settings, their usage counts and their place on shared boards,
    in one transaction. Boards of an organization stay with it, and what the
    person added to other people's boards stays there under `FORMER_USER_ID`:
    never delete words another person speaks with. The person comes from the
    token only. A new column that names a person must be handled there:
    `personal-data.test.ts` fails until it is, and `me-data.pg.test.ts` reads
    every row of every table for the deleted id. The screen says what it does not
    touch (the Janua account and the plan, which keeps charging).

## Guards

Checks that keep fixed things fixed. "Unit job" is `pnpm test` in the CI
`build` job; "axe job" is the CI `a11y` job. A guard that reads nothing fails
rather than passing (each one asserts how much it read).

| Guard | What it fails on | Where it lives | Where it runs | Added |
| ----- | ---------------- | -------------- | ------------- | ----- |
| Test discovery | a tracked `*.test.*` the unit job does not run; a package test script that names files by hand; a test the old lists ran that is no longer discovered | `scripts/run-unit-tests.mjs`, `scripts/guards/test-discovery.mjs` | CI build job (`pnpm guards`, `pnpm test:guards`) | voxa#40 |
| Licence (ruling R86) | the removed non-commercial symbol library's name or hosts (case-insensitive) in any tracked file outside a short allowlist (history, legacy-data shim, guards, tests); a vendored symbol set (`apps/*/{public,assets}/symbols/<set>/`) without a licence file at its root or a `NOTICE` entry | `scripts/guards/licence.mjs`; also `packages/symbols/src/no-removed-symbol-hosts.test.ts` (hosts in source), `apps/web/src/symbol-credits-messages.test.ts` (credits copy) | CI build job; unit job | voxa#18, voxa#35 (OBF licence objects), voxa#40 |
| No direct LLM egress (ruling R88) | model-vendor API hosts and SDK imports or dependencies in `apps/` or `packages/` (the Selva client `apps/api/src/lib/selva.ts` may import an OpenAI-compatible SDK); vendor API-key variables (`OPENAI_API_KEY` style) in code, manifests or workflows anywhere | `scripts/guards/llm-egress.mjs` | CI build job | voxa#40 |
| Workflows (A-026) | a workflow without a top-level `permissions:` key or with a write scope there; an action or reusable workflow not pinned to a full commit SHA (or a `docker://` image without a digest); a pin without its version in a trailing comment | `scripts/guards/workflows.mjs` | CI build job | voxa#43 |
| Loud service suites (A-032) | with `CI` set, a `*.pg.test.*` or `*.redis.test.*` suite whose `VOXA_TEST_*` variable is unset; anywhere, a set variable whose host refuses connections | `scripts/run-unit-tests.mjs` (`SERVICE_SUITES`), tests in `scripts/guards/service-suites.test.mjs` | unit job (`pnpm test`) | voxa#43 |
| Public-repo hygiene | RFC 1918 addresses (outside test fixtures and SVG path data), `*.svc.cluster.local` names, the operator SSH host pattern, Cloudflare tunnel ids, `@madfam.io` addresses other than role mailboxes. Real client names are checked by MADFAM's private estate scan, not in this repository. | `scripts/guards/hygiene.mjs` (per-rule allowlist by file) | CI build job | voxa#40 |
| Claims stop-list | public copy claims with nothing behind them (SLA, offline-ready, eye-tracker integrations, gaze as an input of its own, release review by speech therapists …), the retired mailbox, the upgrade dead end | `apps/web/src/lib/claims-stoplist.test.ts` | unit job | voxa#20, voxa#36, voxa#49 |
| Prices and plan limits | a landing price, the committed price copy or a plan limit that differs from the billing catalogue | `scripts/launch/verify-prod-prices.mjs` (its tests in `verify-prod-prices.test.mjs`) | daily smoke; `pnpm test:guards` | voxa#76 |
| Crawling and security headers | robots, sitemap, `llms.txt` and `llms-full.txt` per host (landing host only, no claim the product cannot back; their summary opens with the product one-liner, word for word as in README.md, AGENTS.md, the repository `llms.txt` and both `package.json` descriptions); CSP, HSTS and the static header set | `apps/web/src/lib/crawling.test.ts`, `apps/web/src/lib/security-headers.test.ts`, `apps/web/src/next-config.test.ts`, `apps/api/src/middleware/security-headers.test.ts` | unit job | voxa#21, voxa#49 |
| Authorization regressions | namespaced app roles, org scope, read-only demo board, fail-closed dev auth | `apps/api/src/routes/authz.routes.test.ts`, `apps/api/src/lib/board-access.test.ts` | unit job | voxa#16 |
| Sessions and live sync | a token or `eyJ` in `/api/auth/session` or the session cookie; a proxied write without a same-origin `Origin`; a WebSocket opened without a ticket, with a reused one or with `?accessToken=`; sign-out over GET; a queued save sent under another account | `apps/web/src/lib/auth-session.test.ts`, `api-proxy.test.ts`, `sign-out.test.ts`, `pending-board-save.test.ts`; `apps/api/src/lib/ws-auth.test.ts`, `src/routes/ws-ticket.*.test.ts`; `e2e/specs/session-account.spec.ts`, `e2e/specs/live-sync.spec.ts` | unit job; axe job | voxa#39 |
| Hardcoded UI text | user-facing literals outside the es/en/fr catalogs | `apps/web/src/hardcoded-ui-text.test.ts` | unit job | voxa#29 |
| Service worker | `sw.js` must parse as plain JavaScript and never cache `/api/*` or other origins | `apps/web/src/service-worker.test.ts` | unit job | voxa#32 |
| Auth.js on the public origin | an Auth.js URL (callback, error redirect, sign-out return) built on the server's bind address (`0.0.0.0:3000`), on a host outside `AUTH_PUBLIC_HOSTS` or on another host than the one asked (`VERIFY_SAME_HOST=1`); a non-allow-listed host must answer 400; an `AUTH_URL` in a web manifest; deploy-smoke hosts that differ from the manifest's `AUTH_PUBLIC_HOSTS` | `apps/web/src/lib/public-origin.test.ts`; `e2e/specs/auth-public-origin.spec.ts`; `scripts/launch/verify-auth-public-origin.sh` (both hosts of each environment, strict); `scripts/launch/deploy-contract.test.mjs` | unit job; axe job; after each production and staging web deploy; `pnpm test:guards` | voxa#51, voxa#52 |
| Cosign hold | a deploy workflow whose `sigstore/cosign-installer` pin is not v3, or a Dependabot config that no longer ignores its major updates (cosign v3 signatures are not verified by the cluster's Kyverno) | `scripts/launch/deploy-contract.test.mjs` | `pnpm test:guards` | voxa#46 |
| Dependency fixes deploy | a deploy workflow whose push paths leave out `pnpm-lock.yaml` or the root `package.json` (a fix to a transitive dependency would merge and never run) | `scripts/launch/deploy-contract.test.mjs` | `pnpm test:guards` | voxa#73 |
| Availability floor | a PodDisruptionBudget that allows no voluntary disruption at its Deployment's manifest `replicas` (production or staging; node drains would block); production web or API below 2 replicas or without a budget. Reads git only: the live count is the operator's (invariant 20) | `scripts/launch/deploy-contract.test.mjs` | `pnpm test:guards` | voxa#54 |
| Image optimizer off | `/_next/image` must answer 404 | `apps/web/src/next-config.test.ts`; `scripts/launch/verify-prod-image-optimizer.sh` | unit job; axe job; after each production web deploy | voxa#13 |
| Image smoke and build identity | images on Node 22 without package managers, health 200 under the Deployment's securityContext; deploys wait until `/health` serves the commit's `build` | `.github/workflows/image-smoke.yml`, `apps/*/src/lib/build-info.test.ts`, `scripts/launch/wait-for-build.sh` | image-smoke workflow (Dockerfile, lockfile or `package.json` changes); deploy workflows | voxa#33 |
| Release rehearsal | an API release whose migration breaks the release still serving, whose rollback does not start, whose live edits do not reach the other version, or whose backup does not restore row for row | `scripts/launch/release-rehearsal.mjs`, `.github/workflows/release-rehearsal.yml` | on pull requests that reach the API image | voxa#79 |
| Accessibility (axe) | serious or critical WCAG 2.2 AA violations on public pages, the editor panels, `/app` in four themes and the Spanish landing, `/demo`, `/app` and settings; the demo never opens a dialog over the board (20 taps, 20 utterances, the call to action below the board, axe with it visible) | `e2e/specs/a11y.spec.ts`, `e2e/specs/demo-cta.spec.ts` (also the axe steps in `voice-choice`, `offline-media`, `first-run`, `session-account` and `settings-sync`) | axe job | voxa#4, voxa#36, voxa#40 (Spanish), voxa#44 |
| Scan pause always ends | switch scanning left paused by a voice that never fires `end` or a recorded clip that stalls | `apps/web/src/lib/play-button-speech.test.ts`, `apps/web/src/lib/play-button-media.test.ts`, `e2e/specs/scan-pause.spec.ts` | unit job; axe job (`test:e2e:voices`) | voxa#44, voxa#49 |

Guard output is `file:line rule`, never the matched text, because CI logs of
a public repository are public. To allowlist a file, add its path (not a
wildcard over the repo) to the guard's list with the reason, in the same PR.

Public text follows the same rule as the stop-list: say only what `main` does.
A capability is "shipped" in the README, `docs/capabilities.md`, the landing or
`llms.txt` only when it is merged and tested; anything built but switched off,
beta or pending review says so; and nothing claims a clinical (SLP) review
until a credentialed reviewer has done one (ruling R89).

## How a change ships

1. **Pull request.** CI (`ci.yml`) runs two jobs. `build`: the guards,
   typecheck (mobile and e2e included), `pnpm test` with PostgreSQL 16 and
   Redis 7 service containers, the Drizzle drift step, the EAS config check,
   the mobile bundle export and `pnpm build`. `a11y`: the built standalone web
   server and API, the image-optimizer check, axe, and the browser specs
   (`offline`, `access`, `voices`, `import`, `first-run`, `session`, `live`,
   `sharing`, `settings-sync`) and the strict auth public-origin smoke. A change to a
   Dockerfile, the lockfile, a `package.json` or the build-identity helpers
   also runs `image-smoke.yml`. A change that reaches the API image also runs
   `release-rehearsal.yml`: the image production runs now and the new one, side
   by side on a throwaway PostgreSQL 15 and Redis with synthetic data. A
   migration that the running release cannot live with fails there: ship it in
   two steps (add first, remove after the next release).
2. **Merge to `main`.** The deploy workflows whose path filters match
   (`apps/web/**` or `apps/api/**`, `packages/**`, the Dockerfile, the lockfile
   and the root `package.json`) start for production and staging at the same time. A change that touches only root
   docs, `docs/**` or other non-app paths deploys nothing; a change under
   `k8s/` is applied by Argo CD directly, except `replicas:` (invariant 20).
3. **Build, sign, pin.** Each workflow builds the image with `GIT_SHA`,
   cosign-signs it (cosign-installer held at v3, see [Deploy](#deploy)) and
   commits its digest to `k8s/production` or `k8s/staging`. Argo CD
   auto-syncs the pin; nothing restarts pods by hand.
4. **Wait for the build, then smoke it.** The smoke step runs
   `scripts/launch/wait-for-build.sh` until `/health` (API) or `/api/health`
   (web) serves this commit's `build` (build identity, up to 12 minutes), so
   a green run proves the new image is serving. The production web workflow
   then checks `/demo` and that `/_next/image` answers 404, and both web
   workflows run the strict auth smoke
   (`VERIFY_SAME_HOST=1 scripts/launch/verify-auth-public-origin.sh` on the
   landing and app host: each host's Auth.js callback stays on that host).
5. **Staging (retired).** Staging was retired on 2026-10-18 (its Argo CD app and namespace were removed). The staging
   deploy workflows and the daily signed-in specs run only while the
   repository variable `STAGING_ENABLED` is `true`; unset, they are skipped.
   Setting it back to `true` once a staging environment exists restores them
   (`scripts/launch/staging-gate.test.mjs` keeps the gate on every staging job).
6. **Daily smoke** (`e2e-smoke.yml`): read-only production checks, and, while
   `STAGING_ENABLED` is `true`, the signed-in specs against staging.
7. **Environment changes ship in two steps when an image depends on them.**
   Argo CD applies a `k8s/` change as soon as the merge lands, minutes before
   an image built from the same merge rolls out (step 4). So a manifest
   change and the image that needs it never travel in one PR when the old
   image cannot run with the new manifest: first ship the image that works
   both ways, wait until `/api/health` (or `/health`) serves its `build`,
   then change the manifest in a manifest-only PR (and the reverse order to
   remove a variable an old image needs). The sign-in fix followed this
   order: voxa#50 pinned `AUTH_URL` (manifest), voxa#51 shipped the image
   that no longer needs it while the pin stayed, and voxa#52 removed the pin
   and made the deploy smoke strict only after voxa#51 was verified serving.

## Deploy

| Workflow                                                     | Trigger                                                        | Effect                                                                           |
| ------------------------------------------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `deploy-voxa-api.yml`                                        | push to `main` touching `apps/api/**`, `packages/**`, `pnpm-lock.yaml` or the root `package.json`; dispatch | build, cosign-sign, pin digest in `k8s/production`, wait for `/health` to serve this commit's `build` |
| `deploy-voxa-web.yml`                                        | push to `main` touching `apps/web/**`, `packages/**`; dispatch | same for web (`/api/health` `build`); then smoke `/demo`, `/_next/image` → 404 and the strict auth public-origin smoke on both production web hosts |
| `deploy-voxa-api-staging.yml`, `deploy-voxa-web-staging.yml` | push to `main` with the same paths (plus the workflow file); dispatch | build, cosign-sign, pin digest in `k8s/staging`, wait for the staging host to serve this commit's `build` (web: then the strict auth smoke on both staging web hosts); never gates production. Skipped unless the repository variable `STAGING_ENABLED` is `true` (staging retired 2026-10-18) |
| `mobile-eas.yml`, `mobile-eas-submit.yml`, `ghcr-public.yml` | dispatch only                                                  | EAS build/submit, package visibility                                             |
| `e2e-smoke.yml` ("Daily smoke")                              | daily schedule; dispatch                                       | job `smoke`: read-only production checks (`verify-prod-ga`, `verify-prod-demo`, `verify-prod-redis`, which warns until Redis is bound; Playwright smoke and axe on public pages). Job `staging-signed-in`: the signed-in specs against staging; skipped unless the repository variable `STAGING_ENABLED` is `true` (staging retired 2026-10-18), and skips with a notice without the `VOXA_STAGING_*` secrets |

Argo CD auto-syncs the pinned manifests; the web pin commit also bumps the pod
template's `restartedAt`, so no workflow calls Argo or restarts pods, and no
workflow holds an identity-provider or platform credential. Each deploy
workflow has its own concurrency group. GitHub-hosted jobs are pinned to
`ubuntu-24.04`. Every workflow declares a read-only top-level token
(`permissions: contents: read`); the deploy jobs ask for exactly what they
use (`packages: write` to push, `id-token: write` for keyless cosign,
`contents: write` for the digest pin) and `ghcr-public.yml`'s job for
`packages: write`. Every action is pinned to a full commit SHA with its
version in a trailing comment (`@<sha> # v4.4.0`); `.github/dependabot.yml`
updates them weekly (minor and patch grouped; each major alone), and the
workflows guard fails on anything else. `sigstore/cosign-installer` is held
at v3 (cosign v2): cosign v3 writes its signature as an OCI 1.1 referrer
bundle, which the cluster's Kyverno version does not verify yet; Dependabot
ignores its majors, and `scripts/launch/deploy-contract.test.mjs` fails if a
deploy workflow moves off v3 (voxa#46). CI
cancels a pull request's superseded run; runs on `main` are never cancelled. Full runbook: [docs/deploy/ENCLII.md](./docs/deploy/ENCLII.md);
on-call: [docs/ops/RUNBOOK.md](./docs/ops/RUNBOOK.md).

Both images build from `node:22-alpine` pinned by digest (through
`mirror.gcr.io`), and their runtime stage deletes npm, npx, corepack and yarn;
nothing at runtime needs them (the API migrates in-process). `image-smoke.yml`
builds both images without pushing on changes to a Dockerfile, the lockfile or
a `package.json`, and checks Node 22, no package manager, and `/health` (API) /
`/api/health` (web) answering 200 under the Deployment's securityContext.

Build identity: the deploy workflows pass `GIT_SHA=<commit>` as a build arg,
the runner stage sets it as `GIT_SHA` (default `unknown`), and the API
`/health`, `/health/ready` and the web `/api/health` serve it as `build`
(`src/lib/build-info.ts` in each app: a 7–40 character hex id or `unknown`,
nothing else). Every deploy smoke runs `scripts/launch/wait-for-build.sh`,
which polls for up to 12 minutes (Argo CD polls git about every 3 minutes,
then the surge rollout) until `build` equals the commit, so a green deploy run
proves the new image is serving, not just that an old pod answers 200.

## Pending work and known gaps

As of 2026-12-22. This is the single pending-work list for the repository;
`llms.txt` and [docs/capabilities.md](./docs/capabilities.md) point here. Product and launch phases live in
[docs/launch/GA_ROADMAP.md](./docs/launch/GA_ROADMAP.md). Priorities: **P0**
blocks production use, **P1** next, **P2** planned, **P3** cleanup.

| Item                                                                                                                                                                                                                         | Why it matters                                                                                                                                                                          | Priority | Kind                                                                            | Tracking |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------- | -------- |
| **Clinical review of record is pending (ruling R89).** No credentialed speech-language pathologist has reviewed the es-MX core vocabulary, the core-size order, the Spanish symbol keywords, the Spanish predictor table or the agreement rules. The June 2026 "SLP sign-off" was an internal product check and is withdrawn (`docs/launch/SLP_SIGNOFF.md`). | Clinical accuracy for real communicators; public copy must keep saying "pending clinical review". | P1 | Owner (engage a reviewer of record; the packet to hand them is `pnpm --filter @voxa/clinical-review packet`, see `docs/launch/SLP_SIGNOFF.md`) | R89 |
| **Mobile store builds are not set up.** The app is on Expo SDK 57, shows symbols and bundles in CI, but the EAS project, the App Store Connect and Google Play listings and the repository variables and secrets the mobile workflows read do not exist yet. | No preview or store build has ever been produced; the workflows stop with a message naming each missing variable. | P1 | Owner setup (names and commands in `docs/launch/MOBILE_GA.md`) | — |
| **Three packages under the mobile tooling keep an advisory whose fix does not fit.** `glob` 13 (Expo CLI; one of its two fixes is only in 14), `minimatch` 10 (`glob` and `@expo/fingerprint`; the fix is in 11) and `decode-uri-component` 0.2 under `expo-router`'s `query-string` 7 (the fix, 0.5.1, is ESM-only and `query-string` 7 loads it with `require`). | Build tooling, except `decode-uri-component`, which ships in the app and only parses the app's own deep links. | P3 | Upstream (re-check on each Expo SDK release) | — |
| **Staging is retired.** Staging was retired on 2026-10-18 (its Argo CD app and namespace were removed); the staging hostnames answer 502. The staging deploy workflows and the daily signed-in specs are skipped while the repository variable `STAGING_ENABLED` is unset. `k8s/staging/` stays in git for a future staging. | The API's releases are rehearsed on the pull request (`release-rehearsal.yml`: migrations, rolling update, live edits across versions, rollback, restored backup) and the web's in the CI `a11y` job against the built server. What no rehearsal covers: the cluster itself, the real identity service and real traffic. | P3 | Owner decision (bring staging back or remove `k8s/staging/` and the staging workflows); to restore: recreate the environment, then set `STAGING_ENABLED=true` | — |
| **No paid plan has been observed end to end yet.** The chain is built: billing sends the identity service the plan id (`voxa_family`, `voxa_clinic`) and retries until it lands, the identity service puts `voxa_tier` in every token it mints, and the API grants that plan's limits. The hosted checkout is off in the billing service, so nobody has bought one. | Until one purchase is watched from payment to limits, treat the chain as untested in production. Fails safe: no one gets a paid plan they did not buy. | P1 | Owner: open the checkout for `voxa` in the billing service (the draft [dhanam#1145](https://github.com/madfam-org/dhanam/pull/1145), after the payment portal and the renewal reminders are set and a test purchase has passed), then buy the first Family plan. No Voxa change is needed: the landing's buttons follow the billing service, and the buyer comes back to their boards | Y1 |
| **Production has no Redis address yet.** The API Deployment reads `REDIS_URL` from the `voxa-api-runtime` ExternalSecret; until the platform's secret intake writes the value, `/health/ready` reports `syncHub: local`. | With two production replicas, a co-editor on the other pod sees no live change and presence counts one pod. Data is safe (writes are compare-and-set). | P1 | Platform operator: write `redis_url` through the intake target `voxa/api-runtime` (shared Redis with AUTH, this app's own DB index), then `REQUIRE_REDIS=1 ./scripts/launch/verify-prod-redis.sh` | — |
| **Media bytes live in the shared PostgreSQL.** Uploads are size-capped, type-checked and quota-bound per user, but the bytes are stored in `media_assets.data`. | Large media grows the shared database, its backups and WAL. | P2 | Owner ruling (object storage behind signed URLs) | — |
| **Prettier is not enforced.** `pnpm format` exists but CI does not check it, and several files predate it.                                                                                                                   | Formatting drifts and creates noise in unrelated PRs.                                                                                                                                   | P3       | Engineering work (one reformat, then a CI check)                                | —        |
| **Selva predictions are off.** `SELVA_ENABLED` defaults to `false`, so every text suggestion comes from the local predictor. Turning it on needs a Janua service client for this edge, its id and secret delivered to the API, and a local model behind Selva for `restricted` requests. | Until then suggestions are rule-based only. Turning it on early is safe (every failure falls back to local) but pointless. | P2 | Ecosystem and operator work; no Voxa code change is needed | — |
| **Kyverno signature exceptions are still in both overlays.** `k8s/*/signature-policyexception.yaml` exempt the Voxa Deployments from image-signature verification. Removing them is voxa#34, which waits on read-only cluster checks (Argo diff mode and prune policy) so the removal cannot stall the Argo apps. | Signed images are not verified at admission until then. | P2 | Owner (run the checks in voxa#34, then merge it) | voxa#34 |
| **cosign is held at v2 (cosign-installer v3).** cosign v3 signatures are OCI 1.1 referrer bundles, which the cluster's Kyverno does not verify yet. | Taking cosign v3 before Kyverno verifies it would fail admission once the exceptions above are gone. | P3 | Ecosystem work in Enclii (Kyverno that verifies the bundle format), then the installer major | voxa#46 |
| **One internal literal left in deploy-functional files.** The Kubernetes web deployments still carry the OAuth client id as a literal. (The `apps/web/src/lib/pricing.ts` comment that pointed at a now-private pricing document was reworded on 2026-10-04.) | The operational and commercial docs moved out on 2026-10-03; this needs a deploy-touching change. | P2 | Engineering work (read the client id from configuration) | — |

The Next image optimizer gap listed here before 2026-10-02 is closed (#13,
invariant 6).

## Commercial pipeline state (2026-12-22)

What is true for Voxa at each stage of MADFAM's commercial pipeline, read on
`main` and against the public hosts on 2026-12-22:

- **Discovery.** `voxa.madfam.io` serves `robots.txt`, `sitemap.xml` and
  `llms.txt` (built in `apps/web/src/lib/crawling.ts`; guarded by the
  "Crawling and security headers" row under [Guards](#guards)). No visitor
  analytics loads on it.
- **Conversion.** The landing reads Family's and the institutional plan's prices
  from the billing catalogue. Family's button opens the hosted checkout when the
  billing service sells it, and a discovery call on the MADFAM booking page
  until then (today). The institutional plan is always quoted after a call.
- **Fulfillment.** The API grants limits from the Janua `voxa_tier` claim; no
  paid plan has been observed granted end to end (row "No paid plan has been
  observed end to end yet" under [Pending work and known gaps](#pending-work-and-known-gaps)).
- **Customer success.** Contact is the `hola@madfam.io` role mailbox; public
  copy claims no SLA (the claims stop-list guard). `status.madfam.io` lists
  Voxa's landing, app and API.
- **Virality and expansion.** No bundle or partner plan exists. The
  institutional plan is priced per seat and checkout sends a quantity of one, so
  its seats are invoiced, not bought online.

Cross-repo source: the
[2026-11-26 business pipeline audit](https://github.com/madfam-org/internal-devops/blob/main/audits/2026-11-26-business-pipeline/README.md)
in MADFAM's private operations repository.

## Related repositories and contracts

- **Janua (identity).** The API verifies Janua access tokens with `jose`
  (`src/lib/janua.ts`): JWKS from `JANUA_JWKS_URL` (default
  `${JANUA_ISSUER_URL}/.well-known/jwks.json`), `iss` = `JANUA_ISSUER_URL`,
  `aud` = `JANUA_AUDIENCE` (default `voxa`), RS256 only, 30 s clock tolerance.
  Roles come only from namespaced app roles in `roles` (`voxa:admin`,
  `voxa:editor`, `voxa:slp`); bare organization roles are ignored, editors and
  admins act only inside their own `org_id`, owners edit their own boards and
  `demo-core` is read-only (`src/lib/board-access.ts`). Development headers
  (`X-Voxa-User-Id`/`X-Voxa-Role`) need `VOXA_DEV_AUTH=true` and never work in
  production. The web signs in through Auth.js with the Janua OIDC provider
  (`AUTH_SECRET`, `AUTH_JANUA_ISSUER`, `AUTH_JANUA_CLIENT_ID`,
  `AUTH_JANUA_CLIENT_SECRET`, `AUTH_PUBLIC_HOSTS`, no `AUTH_URL`;
  invariants 17 and 19). The Voxa web client is first-party (no consent
  screen) and registers the Auth.js callback and the sign-in page for each
  of the four web hosts. Voxa setup and troubleshooting:
  [docs/auth/JANUA.md](./docs/auth/JANUA.md). Janua contracts Voxa relies on:
  [ecosystem integration guide](https://github.com/madfam-org/janua/blob/main/docs/guides/ECOSYSTEM_INTEGRATION.md),
  [organization claims and app roles](https://github.com/madfam-org/janua/blob/main/docs/architecture/CLAIMS_DE_ORGANIZACION_Y_SERVICE_PRINCIPALS.md),
  [first-party pre-consent](https://github.com/madfam-org/janua/blob/main/docs/architecture/SILENT_SSO_SESSION.md#b6--pre-consent),
  [account switching (`prompt=select_account` / `prompt=login`)](https://github.com/madfam-org/janua/blob/main/docs/architecture/SILENT_SSO_SESSION.md#account-switching-l1l3),
  [revocation and `POST /oauth/revoke` (RFC 7009)](https://github.com/madfam-org/janua/blob/main/docs/runbooks/oauth-shared-state-redis.md#post-oauthrevoke-rfc-7009)
  and [readiness semantics](https://github.com/madfam-org/janua/blob/main/docs/runbooks/oauth-shared-state-redis.md#health-and-readiness)
  (janua#694–#698). Ecosystem view:
  [Janua integration guide](https://github.com/madfam-org/solarpunk-foundry/blob/main/docs/JANUA_INTEGRATION.md).
- **Entitlements (Janua claim, ADR-006).** The plan tier is a claim on the
  Janua access token: `voxa_tier`, one of `free`, `family`, `clinic`.
  `src/lib/entitlement.ts` reads it from the token `teamAuth()` has already
  verified (`TeamContext.tierClaim`) and holds the one tier → features table
  (`boards:N`, `ai:basic`, `team:N`). Dhanam (billing) is the only
  writer of the claim and writes it through Janua; Voxa never calls Dhanam.
  Exact values only (never a plan or SKU id); a missing, malformed or unknown
  claim resolves to `free` and logs one line without the claim value.
  `GET /v1/billing/entitlement` answers `{ tier, features, source: 'janua' }`.
  A tier change reaches Voxa when the user's next token is minted (Settings can
  ask for one). Billing sends the plan id, never its own tier names; the
  identity service reads `voxa_clinic` as product `voxa`, tier `clinic`.
- **Selva (model gateway).** Text predictions use Selva's OpenAI-compatible
  `/v1/chat/completions` (`src/lib/selva.ts`), authenticated by a Janua
  `client_credentials` token for this service's own client (scope
  `SELVA_SCOPE`, default `selva:infer`; audience is Selva's). Settings:
  `SELVA_ENABLED` (default `false`), `SELVA_BASE_URL`, `SELVA_CLIENT_ID`,
  `SELVA_CLIENT_SECRET` (secret), `JANUA_TOKEN_URL`, optional
  `SELVA_TIMEOUT_MS` (default 2000). Every request is `X-Sensitivity:
  restricted`, which Selva serves only from a local model and otherwise
  refuses with 503.
- **Enclii (deploy).** [Zero-touch contract](https://github.com/madfam-org/enclii/blob/main/docs/guides/ZERO_TOUCH_CONTRACT.md).
