-- All instants are INTEGER epoch milliseconds (UTC). Local dates are TEXT yyyy-MM-dd.

CREATE TABLE users (
  telegram_id INTEGER PRIMARY KEY,
  first_name  TEXT NOT NULL DEFAULT '',
  username    TEXT,
  language    TEXT CHECK (language IN ('uk', 'en')),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE bookings (
  id                         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id                    INTEGER NOT NULL REFERENCES users (telegram_id),
  service_id                 TEXT    NOT NULL,
  staff_id                   TEXT    NOT NULL,
  start_at                   INTEGER NOT NULL,
  end_at                     INTEGER NOT NULL,
  occupied_until             INTEGER NOT NULL,
  status                     TEXT    NOT NULL CHECK (
    status IN ('pending_payment', 'confirmed', 'cancelled', 'completed', 'no_show', 'expired')
  ),
  price_uah                  INTEGER NOT NULL,
  deposit_stars              INTEGER NOT NULL DEFAULT 0,
  hold_expires_at            INTEGER,
  telegram_payment_charge_id TEXT UNIQUE,
  refunded_at                INTEGER,
  cancelled_at               INTEGER,
  cancel_reason              TEXT,
  created_at                 INTEGER NOT NULL,
  updated_at                 INTEGER NOT NULL,
  CHECK (end_at > start_at AND occupied_until >= end_at)
);

-- Last line of defence against double booking: one active booking per staff member and start.
-- Overlaps with different starts are prevented by the re-check inside the BEGIN IMMEDIATE
-- transaction in BookingService (SQLite has no exclusion constraints).
CREATE UNIQUE INDEX bookings_active_staff_start
  ON bookings (staff_id, start_at)
  WHERE status IN ('pending_payment', 'confirmed');

CREATE INDEX bookings_staff_time ON bookings (staff_id, start_at, occupied_until);
CREATE INDEX bookings_user ON bookings (user_id, start_at);

CREATE TABLE time_off (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id   TEXT    NOT NULL,
  start_at   INTEGER NOT NULL,
  end_at     INTEGER NOT NULL,
  reason     TEXT,
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  CHECK (end_at > start_at)
);

CREATE INDEX time_off_staff ON time_off (staff_id, start_at, end_at);

CREATE TABLE waitlist (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users (telegram_id),
  service_id  TEXT    NOT NULL,
  staff_id    TEXT,
  date        TEXT    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'notified', 'expired')),
  created_at  INTEGER NOT NULL,
  notified_at INTEGER
);

CREATE UNIQUE INDEX waitlist_one_active_entry
  ON waitlist (user_id, service_id, date)
  WHERE status = 'waiting';
CREATE INDEX waitlist_lookup ON waitlist (service_id, date, status, created_at);

-- Durable job queue (reminders, hold expiry, refunds, waitlist offers).
CREATE TABLE jobs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  kind         TEXT    NOT NULL,
  payload      TEXT    NOT NULL,
  ref          TEXT,
  dedupe_key   TEXT UNIQUE,
  scheduled_at INTEGER NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  locked_until INTEGER,
  done_at      INTEGER,
  cancelled_at INTEGER,
  failed_at    INTEGER,
  last_error   TEXT,
  created_at   INTEGER NOT NULL
);

CREATE INDEX jobs_due ON jobs (scheduled_at)
  WHERE done_at IS NULL AND cancelled_at IS NULL AND failed_at IS NULL;
CREATE INDEX jobs_ref ON jobs (ref);

-- Outbound notifications that must never be delivered twice (written before sending).
CREATE TABLE sent_notifications (
  key     TEXT PRIMARY KEY,
  sent_at INTEGER NOT NULL
);
