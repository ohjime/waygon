-- The current fleet has one realm. The account subject is private and stable
-- across username changes. A roster ID is safe to use in an assignment.
CREATE TABLE IF NOT EXISTS ride_drivers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    subject text UNIQUE,
    name text NOT NULL,
    last_seen timestamptz,
    position jsonb
);

ALTER TABLE ride_drivers ADD COLUMN IF NOT EXISTS presence_version bigint NOT NULL DEFAULT 0;
-- Imported roster members can own history before a login is provisioned.
-- Only authenticated presence may fill the missing subject.
ALTER TABLE ride_drivers ALTER COLUMN subject DROP NOT NULL;

CREATE SEQUENCE IF NOT EXISTS ride_numbers START 1001;
CREATE TABLE IF NOT EXISTS rides (
    id text PRIMARY KEY DEFAULT ('RES-OW' || nextval('ride_numbers')),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    pickup_at timestamptz NOT NULL,
    booking jsonb NOT NULL,
    booked_by text NOT NULL,
    driver_id uuid REFERENCES ride_drivers,
    progress text NOT NULL DEFAULT 'scheduled'
        CHECK (progress IN ('scheduled','en_route','arrived','in_progress','completed','canceled')),
    billing text NOT NULL DEFAULT 'open' CHECK (billing IN ('open','closed','void')),
    changed_at timestamptz NOT NULL DEFAULT now(),
    CHECK (progress IN ('scheduled','canceled') OR driver_id IS NOT NULL),
    CHECK ((billing='void') = (progress='canceled')),
    CHECK (billing <> 'closed' OR progress='completed')
);
CREATE INDEX IF NOT EXISTS rides_pickup ON rides(pickup_at,id);
CREATE INDEX IF NOT EXISTS rides_driver ON rides(driver_id,progress,pickup_at);

-- One append-only event per committed ride version, including client retries.
CREATE TABLE IF NOT EXISTS ride_events (
    ride_id text NOT NULL REFERENCES rides,
    version integer NOT NULL,
    actor text NOT NULL,
    request_id text NOT NULL,
    fingerprint bytea NOT NULL,
    action text NOT NULL,
    occurred_at timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (ride_id,version),
    UNIQUE (actor,request_id)
);
-- Keep the private identity for replay. Snapshot the visible name and role at
-- the time of the change, without duplicating the booking or its note values.
ALTER TABLE ride_events ADD COLUMN IF NOT EXISTS author text;
ALTER TABLE ride_events ADD COLUMN IF NOT EXISTS actor_role text;
ALTER TABLE ride_events ADD COLUMN IF NOT EXISTS changed_fields text[] NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS ride_notices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ride_id text NOT NULL,
    version integer NOT NULL,
    driver_id uuid NOT NULL REFERENCES ride_drivers,
    kind text NOT NULL CHECK (kind IN ('assigned','updated','removed','canceled')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (ride_id,version) REFERENCES ride_events,
    UNIQUE (ride_id,version,driver_id)
);
CREATE INDEX IF NOT EXISTS notices_driver ON ride_notices(driver_id,created_at);
CREATE TABLE IF NOT EXISTS ride_receipts (
    notice_id uuid PRIMARY KEY REFERENCES ride_notices,
    received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Closing External billing records a handoff only. No payment processor.
CREATE TABLE IF NOT EXISTS ride_closures (
    ride_id text PRIMARY KEY,
    version integer NOT NULL,
    driver_id uuid NOT NULL REFERENCES ride_drivers,
    closed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (ride_id,version) REFERENCES ride_events
);

-- The quote is a price snapshot, independent of subsequent service edits.
ALTER TABLE rides ADD COLUMN IF NOT EXISTS fare jsonb;
ALTER TABLE rides ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS rides_live_pickup ON rides(pickup_at,id)
    WHERE NOT archived AND progress NOT IN ('completed','canceled');
ALTER TABLE rides ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'Dispatch';
-- Server-only source ID, exact times and unrounded measurements. A non-null
-- value marks a fixed CSV fare and cannot be submitted by a web client.
ALTER TABLE rides ADD COLUMN IF NOT EXISTS import_data jsonb;
-- A paid historical record can lack a driver. Normal rides and any ride
-- still open for settlement retain the original assignment requirement.
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='rides'::regclass AND conname='rides_driver_required') THEN
  ALTER TABLE rides ADD CONSTRAINT rides_driver_required CHECK (
   progress IN ('scheduled','canceled') OR driver_id IS NOT NULL
   OR (import_data IS NOT NULL AND progress='completed' AND billing='closed'));
  ALTER TABLE rides DROP CONSTRAINT IF EXISTS rides_check;
 END IF;
END;
$$;
CREATE INDEX IF NOT EXISTS rides_customer ON rides((booking->>'customerId'));
CREATE INDEX IF NOT EXISTS rides_account ON rides((booking->>'accountId'));


CREATE TABLE IF NOT EXISTS ride_messages (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 ride_id text NOT NULL REFERENCES rides,
 driver_id uuid NOT NULL REFERENCES ride_drivers,
 from_driver boolean NOT NULL,
 body text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS ride_thread ON ride_messages(ride_id,driver_id,id DESC);
CREATE TABLE IF NOT EXISTS ride_ratings(
 ride_id text NOT NULL REFERENCES rides,
 by_driver boolean NOT NULL,
 stars integer NOT NULL CHECK(stars BETWEEN 1 AND 5),
 comment text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(ride_id,by_driver)
);
-- Keep feedback attached to the rated driver through later dispatch corrections.
-- Older records carried only a trip ID. Capture the existing assignment once.
ALTER TABLE ride_ratings ADD COLUMN IF NOT EXISTS driver_id uuid REFERENCES ride_drivers;
UPDATE ride_ratings a SET driver_id=r.driver_id FROM rides r WHERE r.id=a.ride_id AND a.driver_id IS NULL;
CREATE INDEX IF NOT EXISTS ratings_by_driver ON ride_ratings(driver_id,created_at DESC,ride_id) WHERE NOT by_driver;
ALTER TABLE rides ADD COLUMN IF NOT EXISTS stops_done integer NOT NULL DEFAULT 0;


CREATE TABLE IF NOT EXISTS ride_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 channel text NOT NULL CHECK(channel IN ('customer','concierge')),
 booking jsonb NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reviewed_at timestamptz,
 reviewed_by text,
 ride_id text UNIQUE REFERENCES rides,
 decision text NOT NULL DEFAULT 'pending' CHECK(decision IN ('pending','booked','declined')),
 CHECK ((decision='booked') = (ride_id IS NOT NULL))
);
ALTER TABLE ride_requests ADD COLUMN IF NOT EXISTS booker jsonb;
CREATE INDEX IF NOT EXISTS request_queue ON ride_requests(decision,requested_at);

ALTER TABLE rides ADD COLUMN IF NOT EXISTS review_fare boolean NOT NULL DEFAULT false;
-- Planned travel is independent of the agreed fare and the temporary Places pins.
ALTER TABLE rides ADD COLUMN IF NOT EXISTS planned_meters integer;
ALTER TABLE rides ADD COLUMN IF NOT EXISTS planned_minutes integer;

-- Short-lived Google Places positions are not part of booking JSON, the
-- audit trail, driver exports, or the points used to evaluate price zones.
CREATE UNLOGGED TABLE IF NOT EXISTS ride_place_points (
    ride_id text NOT NULL REFERENCES rides ON DELETE CASCADE,
    place_id text NOT NULL,
    latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    fetched_at timestamptz NOT NULL,
    PRIMARY KEY (ride_id, place_id)
);
CREATE INDEX IF NOT EXISTS ride_place_expiry ON ride_place_points(fetched_at);

-- One interval per shift. Ordinary heartbeats have no history write. A
-- missing sign-out expires at the same 45-second boundary as live dispatch.
CREATE TABLE IF NOT EXISTS driver_shifts (
 driver_id uuid NOT NULL REFERENCES ride_drivers,
 started_at timestamptz NOT NULL,
 ended_at timestamptz,
 PRIMARY KEY (driver_id,started_at),
 CHECK (ended_at IS NULL OR ended_at>=started_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS driver_shift_open ON driver_shifts(driver_id) WHERE ended_at IS NULL;
INSERT INTO driver_shifts(driver_id,started_at)
 SELECT id,last_seen FROM ride_drivers WHERE last_seen>now()-interval '45 seconds'
 ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION track_driver_shift() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.last_seen IS NOT NULL THEN
    UPDATE driver_shifts SET ended_at=greatest(started_at,least(clock_timestamp(),OLD.last_seen+interval '45 seconds'))
      WHERE driver_id=NEW.id AND ended_at IS NULL;
 END IF;
 IF NEW.last_seen IS NOT NULL THEN
    INSERT INTO driver_shifts(driver_id,started_at) VALUES(NEW.id,NEW.last_seen);
 END IF;
 RETURN NULL;
END;
$$;
CREATE OR REPLACE TRIGGER record_driver_shift AFTER UPDATE OF last_seen ON ride_drivers
 FOR EACH ROW WHEN (
  (OLD.last_seen IS NULL AND NEW.last_seen IS NOT NULL) OR
  (OLD.last_seen IS NOT NULL AND (NEW.last_seen IS NULL OR NEW.last_seen >= OLD.last_seen+interval '45 seconds'))
 ) EXECUTE FUNCTION track_driver_shift();
