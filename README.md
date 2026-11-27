# Slotly

Appointment booking for small service businesses (barbershops, beauty studios, clinics,
tutors) as a Telegram bot plus a Telegram Mini App. Clients book, reschedule and cancel
without installing anything. Staff get notifications, a daily agenda and simple tools to
block time. One deployment serves one business, configured from a YAML file.

![Mini App: services, calendar, confirmation](docs/miniapp.png)

The demo config is a fictional barbershop in Kyiv (`Europe/Kyiv`). It has 3 barbers, 6
services (two need a Telegram Stars deposit), lunch breaks and days off.

## Features

- **Availability engine.** A pure module that computes bookable start times. It handles
  weekly hours, breaks, time off, existing bookings, service duration and buffer, slot step,
  minimum lead time and booking horizon. It works for one staff member or for "any staff".
  It is correct across DST changes and is tested on both Kyiv transitions.
- **Chat booking flow.** The flow is service → staff or "any" → calendar → time grid →
  confirm. It uses inline keyboards and edits one message in place. The flow is stateless:
  each button carries its own state in compact, validated callback data (64-byte limit).
- **Mini App.** The same flow plus "My bookings" (cancel and reschedule). It uses Telegram
  theme colours, MainButton, BackButton and haptics. Every API call is authenticated with
  Telegram `initData` (HMAC-SHA256).
- **No double booking.** Each booking is re-checked inside a `BEGIN IMMEDIATE` transaction,
  and a partial unique index guards staff + start. A test races 8 worker threads, each with
  its own SQLite connection, for one slot: exactly one wins.
- **Cancel and reschedule** follow a policy: free until 3 h before the start. A later cancel
  is allowed, but the deposit is kept.
- **Reminders** are sent 24 h and 2 h before the visit from a durable SQLite job queue. The
  queue survives restarts (leases), never sends a reminder twice (write-before-send log), and
  updates its jobs when a booking is cancelled or moved.
- **Waitlist.** When a full day frees up, the first person waiting (FIFO) gets a deep link
  that opens the free times.
- **Telegram Stars deposits** for selected services. The bot sends an `XTR` invoice with no
  provider token and holds the slot for 15 min. `pre_checkout_query` re-checks the hold, and
  `successful_payment` confirms the booking. An expiry job releases unpaid holds. Cancelling
  within the policy refunds the deposit via `refundStarPayment`. Late or duplicate payments
  are refunded automatically.
- **Staff and owner tools.** Staff are notified of new, cancelled and moved bookings.
  Commands: `/today`, `/agenda <date>`, `/block` (time off, with quick buttons), and `/stats`
  for the owner (weekly bookings, revenue estimate, no-show rate, busiest hours). The agenda
  can mark visits as completed or no-show.
- **i18n.** Ukrainian and English from a typed dictionary: a missing key is a compile error.
  Each user's language is saved.
- **Ops.**
  - Env is validated with zod at startup (fail fast).
  - Long polling for local runs, webhook with secret-token check for production.
  - Graceful shutdown and a global error boundary.
  - Per-user rate limits in the bot and the API.
  - Command menus in both languages; `/healthz`.
  - Multi-stage, non-root Dockerfile.

## Architecture

```mermaid
flowchart LR
  TG[Telegram Bot API] -- updates: polling / webhook --> BOT
  MA[Mini App<br/>Vite + TS] -- "fetch /api/* + initData" --> WEB

  subgraph Node process
    WEB[web/ Hono<br/>webhook · Mini App API · static] --> BOT[bot/ grammY<br/>composers · keyboards · i18n]
    WEB --> SVC
    BOT --> SVC[services/<br/>booking · availability · waitlist · admin · job runner]
    SVC --> DOM[domain/<br/>availability engine · policies · stats<br/>pure, no I/O]
    SVC --> DB[(db/ SQLite<br/>node:sqlite, SQL migrations)]
    SVC -- ports: Notifier, PaymentGateway --> BOT
  end

  BOT -- sendMessage / sendInvoice / refundStarPayment --> TG
```

- `domain/` is pure TypeScript: no clock, no DB, no Telegram.
- `services/` holds the use cases and owns transactions. It talks to the outside world only
  through two ports, `Notifier` and `PaymentGateway`, which the bot implements and the tests
  replace with fakes.
- `main.ts` is the composition root.
- A `Clock` is injected everywhere time matters.

### Stars deposit flow

```mermaid
sequenceDiagram
  actor C as Client
  participant B as Bot / Mini App API
  participant S as BookingService
  participant DB as SQLite
  participant T as Telegram

  C->>B: Confirm "Haircut + beard, Thu 11:00"
  B->>S: create()
  S->>DB: BEGIN IMMEDIATE · re-check slot · INSERT pending_payment (hold 15 min) · enqueue hold_expiry
  B->>T: sendInvoice / createInvoiceLink (currency XTR, no provider token)
  C->>T: Pay with Stars
  T->>B: pre_checkout_query
  B->>S: approveCheckout() — same user, amount, hold still valid (extends hold +5 min)
  B->>T: answerPreCheckoutQuery(ok)
  T->>B: message.successful_payment (telegram_payment_charge_id)
  B->>S: confirmPayment()
  S->>DB: status = confirmed · store charge id · cancel hold_expiry · enqueue reminders
  B->>C: "You are booked!"
  Note over S,DB: Unpaid → hold_expiry job marks it expired and frees the slot.<br/>Paid too late and slot gone → refund job.
  C->>B: Cancel (≥ 3 h before)
  B->>S: cancel() → enqueue refund job
  S->>T: refundStarPayment(user, charge id)
```

## How slot calculation works

For a date, each staff member's working windows are the weekly hours minus breaks.
Wall-clock times such as `10:00` become UTC instants using that date's offset, so
`10:00` is `08:00Z` in winter and `07:00Z` in summer. Candidate starts are stepped through in
real time from the start of each window (every 15 min). A start `s` is offered if all of
these hold:

1. `[s, s + duration)` fits inside the window;
2. `s` is at least `minLeadMinutes` from now and the date is within `horizonDays`;
3. `[s, s + duration + buffer)` does not overlap a confirmed booking, a live unpaid hold or
   time off. The buffer may run past closing time or into a break, but never into another
   client.

For "any staff" the per-staff results are merged and each slot lists who is free. At booking
time the least-loaded person that day is picked. Stepping in real time is what makes DST
days come out right:

- On the spring-forward day the skipped hour simply has no slots.
- On the fall-back day the repeated hour yields two distinct instants.

Callback data stores the start as epoch minutes, never as `HH:mm`, so it stays unambiguous.

Try it without a Telegram token:

```bash
npm install
npm run demo:slots              # tomorrow
npm run demo:slots -- 2026-10-25  # any date ("now" = the day before), e.g. DST fall-back
```

## Running locally

Requirements: Node.js 24+. The project uses the built-in `node:sqlite` and runs TypeScript
natively via type stripping, so there is no build step in development.

1. **Create a bot.** Message [@BotFather](https://t.me/BotFather), send `/newbot` and copy
   the token. Payments in Telegram Stars need no extra setup.
2. **Configure.**
   ```bash
   cp .env.example .env   # set BOT_TOKEN; put your Telegram user id in OWNER_TELEGRAM_IDS
   npm install
   npm run seed           # optional: demo customers, bookings and last week's history
   npm run dev            # bot (long polling) + HTTP server on :3000, restarts on change
   ```
   Open your bot and send `/start`. To try the staff commands, put your Telegram user ID in
   `OWNER_TELEGRAM_IDS`, or in `telegramId` of a staff member in `config/business.yaml`.
3. **Mini App.** Telegram only opens Mini Apps over HTTPS, so expose the server through a
   tunnel:
   ```bash
   npm run build                                  # builds the Mini App into dist/public
   cloudflared tunnel --url http://localhost:3000 # prints https://<random>.trycloudflare.com
   ```
   Set `PUBLIC_URL=https://<random>.trycloudflare.com` in `.env` and restart `npm run dev`.
   On startup the bot points its menu button at `PUBLIC_URL/app/` (`setChatMenuButton`), and
   the main menu gets an "Open app" button. You can also set the same URL in BotFather:
   `/mybots` → your bot → Bot Settings → Menu Button.
   For front-end work, run `npm run dev:miniapp` (Vite on :5173, proxies `/api` to :3000).
4. **Mini App without Telegram.** `npm run build && npm run preview:miniapp` serves the Mini
   App and its API at http://localhost:3000/app/. It uses demo data in memory and the
   development auth bypass. This is how `docs/miniapp.png` was made.

### Production

Set `NODE_ENV=production`, `BOT_MODE=webhook`, `PUBLIC_URL` (https) and `WEBHOOK_SECRET`.
Then run `docker compose up -d --build`. The SQLite database lives on the `slotly-data`
volume. The container runs as the non-root `node` user and has a health check on `/healthz`.

## Configuration

`config/business.yaml` (path set by `BUSINESS_CONFIG_PATH`) is validated at startup. Errors
name the exact field, e.g. `staff.0.schedule.mon: breaks must be inside working hours`.

| Section      | Fields                                                                                                                                                                      |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `business`   | `name`, `timezone` (IANA), `currency`, `address`, `phone`, `defaultLanguage` (`uk`/`en`)                                                                                    |
| `booking`    | `slotStepMinutes`, `minLeadMinutes`, `horizonDays`, `freeCancelHours`, `paymentHoldMinutes`, `remindersMinutesBefore`                                                       |
| `owners`     | Telegram user IDs with full admin rights                                                                                                                                    |
| `services[]` | `id` (≤ 12 chars `a-z0-9-`), `name.{uk,en}`, `durationMinutes`, `bufferMinutes`, `priceUah`, `depositStars` (0 = none)                                                      |
| `staff[]`    | `id`, `name`, `title`, `telegramId` (for notifications and staff commands), `services`, `schedule.{mon..sun}`: `off` or `{ hours: 'HH:mm-HH:mm', breaks: ['HH:mm-HH:mm'] }` |

Environment variables are listed with comments in `.env.example`:

- `BOT_TOKEN`, `NODE_ENV`, `BOT_MODE`, `PUBLIC_URL`, `WEBHOOK_SECRET`, `MINIAPP_URL`;
- `HOST`, `PORT`, `DATABASE_PATH`, `BUSINESS_CONFIG_PATH`, `LOG_LEVEL`;
- `OWNER_TELEGRAM_IDS`, `JOB_POLL_INTERVAL_MS`, `INIT_DATA_MAX_AGE_SECONDS`;
- `MINIAPP_DEV_USER_ID`.

## Scripts

| Script                                  | What it does                                                                                       |
| --------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `npm run dev`                           | Bot + HTTP server with watch mode                                                                  |
| `npm run dev:miniapp`                   | Vite dev server for the Mini App                                                                   |
| `npm run preview:miniapp`               | Mini App + API with demo data, no Telegram needed (after `build`)                                  |
| `npm run build`                         | `tsc` to `dist/` and `vite build` to `dist/public`                                                 |
| `npm start`                             | Run the compiled app                                                                               |
| `npm test`                              | Vitest                                                                                             |
| `npm run lint` / `typecheck` / `format` | ESLint (type-aware), `tsc --noEmit` for server and Mini App, Prettier                              |
| `npm run seed`                          | Demo data; snapshots an existing DB first and refuses to touch one with bookings without `--force` |
| `npm run demo:slots`                    | Print tomorrow's free slots from the config                                                        |

## Testing

```bash
npm test
```

175 tests, none of which need network access or a bot token:

- **Availability engine:** breaks, buffers, half-open intervals, lead time, horizon, day
  off, time off, any-staff merge, and both DST days. Wall-clock to UTC is checked against
  exact ISO instants.
- **Booking service:** create, stale-read and overlap detection, the DB unique guard, the
  8-worker race, the cancellation policy, reschedule and staff authorization.
- **Reminders:** due times, catch-up after downtime (only the closest reminder is sent),
  idempotency, cancellation and reschedule. Restart safety is tested with two "processes"
  on one database file, where an expired lease lets the second take over.
- **Stars payments:** hold, expiry, pre-checkout validation, confirmation, idempotent
  repeats, late payment refund, duplicate charge refund, refund on cancel, retry, and the
  cap on unpaid holds. The Telegram API is replaced by fakes.
- **Bot handlers:** the real bot runs with `botInfo` set. Outgoing calls are captured by an
  API transformer (`bot.api.config.use`) and synthetic updates are fed through
  `bot.handleUpdate`. Covered: language and menu, the full booking flow, editing in place,
  the "slot just taken" toast, forged callback data, invoice payload, pre-checkout and
  `successful_payment`, staff command authorization, the error boundary and flood limits.
- **Mini App API** via Hono's `app.request()`: auth (missing, forged or stale initData),
  the dev bypass rules, rate limit, booking, 409 on a taken slot, the invoice link, input
  validation, IDOR and the webhook secret.
- **Config** and **initData** validation. The initData fixture is signed in the test exactly
  as the Telegram docs describe, independently of the implementation.

## Security notes

- **Mini App auth.** Each API request carries `Authorization: tma <initData>`. The server
  recomputes the HMAC as the Telegram docs specify:
  `secret = HMAC_SHA256("WebAppData", bot_token)`, then
  `hash = HMAC_SHA256(secret, data_check_string)`. It compares with `timingSafeEqual`,
  rejects an `auth_date` older than `INIT_DATA_MAX_AGE_SECONDS`, and only then trusts the
  user ID.
- **Dev bypass.** With `NODE_ENV=development` **and** an explicit `MINIAPP_DEV_USER_ID`, a
  request without initData is treated as that user, so the Mini App works in a normal
  browser. It cannot be enabled in production in two ways:
  - Env validation refuses to start if `MINIAPP_DEV_USER_ID` is set with any other
    `NODE_ENV`.
  - The middleware checks `NODE_ENV` again on its own.
  - A warning is logged whenever the bypass is active.
- **Webhook.** `setWebhook` registers a `secret_token`. Every webhook request must echo it
  in `X-Telegram-Bot-Api-Secret-Token`; the check is constant-time, and anything else gets 401.
- **Authorization.** Staff and owner rights come only from the config (Telegram IDs). The
  bot layer checks them, and the services check them again: staff manage only their own
  bookings, owners manage all, and `/stats` is owner-only. Customers can only see and change
  their own bookings; others return 404.
- **Input.** All callback data, query parameters and bodies are validated with zod or
  regexes. Every dynamic value in Telegram HTML messages is escaped. The Mini App builds the
  DOM with text nodes only. Request bodies are size-limited.
- **Secrets.** There is no token in the repo, only `.env.example`. The logger redacts token
  and initData fields.

## Project structure

```
config/business.yaml        demo business (Kyiv barbershop)
migrations/001_init.sql     schema: users, bookings, time_off, waitlist, jobs, sent_notifications
src/
  domain/                   pure logic: availability engine, policies, stats, time helpers, types
  db/                       connection + transactions, migrator, repositories (incl. job queue)
  services/                 booking, availability, waitlist, admin, reminders, job runner, ports
  bot/                      grammY: features/ (start, booking, my-bookings, payments, admin),
                            callback-data codec, keyboards, i18n/, notifier, Stars gateway
  web/                      Hono app: webhook, Mini App API, initData auth, rate limit, static
  config/                   env + business config schemas (zod)
  lib/                      clock, logger
  scripts/                  seed, demo-slots, preview-miniapp
  main.ts                   composition root + lifecycle
miniapp/                    Vite + vanilla TypeScript Mini App
tests/                      Vitest: domain, services, bot, web, helpers
```

## Limitations

- One business per deployment, and one process. The job queue and SQLite transactions are
  safe across processes, but the in-memory rate limits are per process.
- Schedules do not support overnight shifts that cross midnight.
- Prices are shown in UAH and paid on site. Only the optional deposit is paid in Stars.

## License

[MIT](LICENSE) © Vova Dudnyk
