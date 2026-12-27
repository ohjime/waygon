CREATE TABLE IF NOT EXISTS fleet_settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 data jsonb NOT NULL
);

ALTER TABLE fleet_settings ADD COLUMN IF NOT EXISTS branding jsonb NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS fleet_members (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subject text,
 username text NOT NULL,
 role text NOT NULL CHECK(role IN ('driver','admin')),
 disabled boolean NOT NULL DEFAULT false,
 profile jsonb NOT NULL DEFAULT '{}',
 version integer NOT NULL DEFAULT 1,
 UNIQUE (role,subject)
);
CREATE UNIQUE INDEX IF NOT EXISTS fleet_members_name ON fleet_members(role,lower(username));
INSERT INTO fleet_members (id,subject,username,role)
 SELECT id,subject,name,'driver' FROM ride_drivers ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS directory (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK(kind IN ('customer','account','vehicle')),
 version integer NOT NULL DEFAULT 1,
 archived boolean NOT NULL DEFAULT false,
 data jsonb NOT NULL,
 creator text NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS directory_kind ON directory(kind,archived);
CREATE UNIQUE INDEX IF NOT EXISTS directory_contact ON directory((regexp_replace(regexp_replace(data->>'phone','[^0-9]','','g'),'^1([0-9]{10})$','\1')))
 WHERE kind='customer' AND NOT archived;
CREATE UNIQUE INDEX IF NOT EXISTS directory_plate ON directory((upper(regexp_replace(data->>'plate','[^a-zA-Z0-9]','','g'))))
 WHERE kind='vehicle' AND NOT archived;
CREATE UNIQUE INDEX IF NOT EXISTS directory_name ON directory(kind,lower(data->>'name'))
 WHERE kind='account' AND NOT archived;
ALTER TABLE fleet_members ADD COLUMN IF NOT EXISTS dispatch_only boolean NOT NULL DEFAULT false;
ALTER TABLE ride_drivers ADD COLUMN IF NOT EXISTS last_position jsonb;
ALTER TABLE ride_drivers ADD COLUMN IF NOT EXISTS forced_offline boolean NOT NULL DEFAULT false;
ALTER TABLE ride_drivers ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES directory;
ALTER TABLE fleet_members ADD COLUMN IF NOT EXISTS preferences jsonb NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS driver_vehicle ON ride_drivers(vehicle_id);
