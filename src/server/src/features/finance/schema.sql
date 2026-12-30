-- The ride handoff, fleet reconciliation, invoice and payout dates are
-- independent. No instrument numbers, credentials or processor tokens.
CREATE TABLE IF NOT EXISTS invoices (
 id text PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES directory,
 company text NOT NULL,
 customer text NOT NULL,
 address text NOT NULL,
 return_address text NOT NULL,
 issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 due_on date NOT NULL,
 paid_at timestamptz,
 reference text NOT NULL DEFAULT '',
 version integer NOT NULL DEFAULT 1
);
CREATE SEQUENCE IF NOT EXISTS invoice_numbers START 1001;
CREATE TABLE IF NOT EXISTS ledger (
 ride_id text PRIMARY KEY REFERENCES rides,
 driver_id uuid REFERENCES ride_drivers,
 account_id uuid REFERENCES directory,
 method text NOT NULL CHECK(method IN ('External','Invoice','Cash','Cancellation')),
 charges jsonb NOT NULL,
 adjustments jsonb NOT NULL,
 commission integer CHECK(commission>=0),
 flags jsonb NOT NULL,
 approved_at timestamptz,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 settled_at timestamptz,
 reference text NOT NULL DEFAULT '',
 invoice_id text REFERENCES invoices,
 payout_at timestamptz,
 payout_ref text NOT NULL DEFAULT '',
 version integer NOT NULL DEFAULT 1,
 CHECK(invoice_id IS NULL OR method='Invoice'),
 CHECK(payout_at IS NULL OR (commission IS NOT NULL AND settled_at IS NOT NULL))
);
ALTER TABLE ledger ADD COLUMN IF NOT EXISTS imported_paid boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS ledger_date ON ledger(recorded_at DESC);
CREATE INDEX IF NOT EXISTS ledger_invoice ON ledger(invoice_id);
CREATE TABLE IF NOT EXISTS disputes (
 ride_id text PRIMARY KEY REFERENCES ledger,
 amount integer NOT NULL CHECK(amount>0),
 reason text NOT NULL,
 opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','won','lost')),
 resolution text NOT NULL DEFAULT '',
 resolved_at timestamptz
);
CREATE TABLE IF NOT EXISTS billing_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 ride_id text NOT NULL REFERENCES ledger,
 action text NOT NULL,
 author text NOT NULL,
 reference text NOT NULL DEFAULT '',
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS billing_events_by_ride ON billing_events(ride_id,id);
CREATE TABLE IF NOT EXISTS report_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind text NOT NULL,
 from_date date NOT NULL,
 to_date date NOT NULL,
 author text NOT NULL,
 generated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 data jsonb NOT NULL
);

ALTER TABLE report_runs ADD COLUMN IF NOT EXISTS report_zone text NOT NULL DEFAULT 'America/Edmonton';

-- The order ID is also the processor idempotency key. Do not put a checkout
-- link into an operation receipt, report, search result, return URL or log.
CREATE TABLE IF NOT EXISTS stripe_profiles (
 customer_id uuid NOT NULL REFERENCES directory, live boolean NOT NULL,
 id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(), remote_id text UNIQUE, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(customer_id,live)
);
CREATE TABLE IF NOT EXISTS stripe_card_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),profile_id uuid NOT NULL REFERENCES stripe_profiles(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hosted_payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 ride_id text NOT NULL REFERENCES ledger,
 version integer NOT NULL,
 live boolean NOT NULL,
 amount integer NOT NULL CHECK(amount BETWEEN 50 AND 99999999),
 state text NOT NULL DEFAULT 'creating',
 remote_id text UNIQUE,
 page_url text,
 expires_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE hosted_payments DROP CONSTRAINT IF EXISTS hosted_payments_ride_id_version_live_key;
ALTER TABLE hosted_payments DROP CONSTRAINT IF EXISTS hosted_payments_state_check;
ALTER TABLE hosted_payments ADD CONSTRAINT hosted_payments_state_check CHECK(state IN ('creating','open','paid','expired','failed','released'));
ALTER TABLE hosted_payments ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE hosted_payments ADD COLUMN IF NOT EXISTS attempted_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS payment_version_active ON hosted_payments(ride_id,version,live) WHERE state IN ('creating','open');
CREATE UNIQUE INDEX IF NOT EXISTS payment_session_active ON hosted_payments(ride_id) WHERE live AND state IN ('creating','open');

-- A new grant never revives an old booking after consent is withdrawn.
-- Card choice is a digest of the Stripe customer and payment method IDs.
CREATE TABLE IF NOT EXISTS card_authorizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 profile_id uuid NOT NULL REFERENCES stripe_profiles(id),
 choice text NOT NULL CHECK (choice ~ '^[0-9a-f]{64}$'),
 brand text NOT NULL, last_four text NOT NULL CHECK (last_four ~ '^[0-9]{4}$'),
 terms text NOT NULL, authorized_by text NOT NULL,
 authorized_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_at timestamptz, revoked_by text,
 CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS card_authorizations_active ON card_authorizations(profile_id,choice) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS card_authorizations_history ON card_authorizations(profile_id,choice,authorized_at DESC);

-- This table tracks simulated attempts. Only an unconfirmed, already stored
-- intent can advance to confirmation. It never pays the accounting ledger.
CREATE TABLE IF NOT EXISTS sandbox_card_payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 ride_id text NOT NULL REFERENCES ledger, version integer NOT NULL,
 authorization_id uuid NOT NULL REFERENCES card_authorizations,
 amount integer NOT NULL CHECK(amount BETWEEN 50 AND 99999999),
 state text NOT NULL DEFAULT 'preparing' CHECK(state IN ('preparing','pending','paid','declined','authentication_required','failed')),
 intent text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK ((state IN ('preparing','failed')) = (intent IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS sandbox_card_once ON sandbox_card_payments(ride_id)
 WHERE state IN ('preparing','pending','paid');
CREATE INDEX IF NOT EXISTS sandbox_card_history ON sandbox_card_payments(ride_id,version,created_at DESC);
