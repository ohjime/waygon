-- A registration belongs to one authenticated session. Logging out also
-- revokes delivery. No plaintext device token is persisted.
CREATE TABLE IF NOT EXISTS push_devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 session_digest bytea UNIQUE NOT NULL REFERENCES waygon_sessions ON DELETE CASCADE,
 member_id uuid NOT NULL REFERENCES fleet_members,
 fingerprint bytea UNIQUE NOT NULL,
 token bytea NOT NULL,
 platform text NOT NULL CHECK(platform IN ('ios','android')),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS push_devices_driver ON push_devices(member_id);
-- Passenger contacts and message bodies are resolved just before sending.
-- Delivery rows and event records contain no credentials or contact details.
CREATE TABLE IF NOT EXISTS deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 ride_id text NOT NULL REFERENCES rides,
 version integer NOT NULL,
 device_id uuid REFERENCES push_devices ON DELETE SET NULL,
 source text UNIQUE NOT NULL,
 channel text NOT NULL CHECK (channel IN ('push','sms','email')),
 purpose text NOT NULL CHECK (purpose IN ('assignment','message','confirmation','receipt','reminder')),
 settings_version integer,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 due_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL DEFAULT 'queued',
 reminder_at timestamptz,
 attempts integer NOT NULL DEFAULT 0,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE deliveries DROP CONSTRAINT IF EXISTS deliveries_purpose_check;
ALTER TABLE deliveries ADD CONSTRAINT deliveries_purpose_check CHECK
 (purpose IN ('assignment','message','confirmation','receipt','reminder','dispatch_booking','driver_assignment','driver_reminder','passenger_reminder'));
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS recipient_slot integer;
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS requested_by text;
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS reminder_at timestamptz;
ALTER TABLE deliveries DROP CONSTRAINT IF EXISTS deliveries_state_check;
ALTER TABLE deliveries ADD CONSTRAINT deliveries_state_check CHECK
 (state IN ('queued','sending','accepted','rejected','uncertain','superseded','retry','unregistered','expired','disabled'));
CREATE INDEX IF NOT EXISTS deliveries_due ON deliveries(due_at) WHERE state IN ('queued','retry','sending');
CREATE INDEX IF NOT EXISTS deliveries_ride ON deliveries(ride_id,created_at DESC);
CREATE INDEX IF NOT EXISTS deliveries_device ON deliveries(device_id);
CREATE TABLE IF NOT EXISTS delivery_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 delivery_id uuid NOT NULL REFERENCES deliveries,
 state text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS delivery_events_history ON delivery_events(delivery_id,id);
CREATE OR REPLACE FUNCTION waygon_delivery_history() RETURNS trigger AS $$
BEGIN
 INSERT INTO delivery_events(delivery_id,state) VALUES (NEW.id,NEW.state);
 RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE OR REPLACE TRIGGER waygon_delivery_state AFTER INSERT OR UPDATE OF state ON deliveries
 FOR EACH ROW EXECUTE FUNCTION waygon_delivery_history();
