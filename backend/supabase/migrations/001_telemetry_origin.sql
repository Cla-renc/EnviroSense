-- ==============================================================================
-- EnviroSense Migration 001: Separate Test & Unverified Data from ESP32 Telemetry
-- Safe, idempotent, non-destructive migration (preserves all existing rows).
-- Run this in Supabase Dashboard -> SQL Editor -> New Query.
--
-- Optional pre-flight read-only check before running:
--   SELECT DISTINCT status, COUNT(*) FROM public.device_status GROUP BY status;
-- ==============================================================================

BEGIN;

-- 1. Add telemetry_origin with DEFAULT 'unverified' (and enforce default if column
--    already existed) so older/unknown rows are NEVER promoted to 'esp32'.
ALTER TABLE public.environmental_readings
  ADD COLUMN IF NOT EXISTS telemetry_origin TEXT NOT NULL DEFAULT 'unverified';

ALTER TABLE public.environmental_readings
  ALTER COLUMN telemetry_origin SET DEFAULT 'unverified';

-- 2. Ensure the telemetry_origin CHECK constraint allows ('esp32', 'test', 'unverified')
ALTER TABLE public.environmental_readings
  DROP CONSTRAINT IF EXISTS environmental_readings_telemetry_origin_check;

ALTER TABLE public.environmental_readings
  ADD CONSTRAINT environmental_readings_telemetry_origin_check
  CHECK (telemetry_origin IN ('esp32', 'test', 'unverified'));

-- 3. Tag known software-generated test records as 'test' without deleting them.
--    ESCAPE '\' ensures '_' in 'TEST\_%' is matched literally, not as a wildcard.
UPDATE public.environmental_readings
SET telemetry_origin = 'test'
WHERE sample_id LIKE 'TEST\_%' ESCAPE '\'
  AND telemetry_origin <> 'test';

-- 4. Index for fast Live dashboard queries (device_id + telemetry_origin = 'esp32')
CREATE INDEX IF NOT EXISTS idx_readings_device_origin_recorded_at
  ON public.environmental_readings (device_id, telemetry_origin, recorded_at DESC);

-- 5. Safely replace ONLY the CHECK constraint attached to public.device_status.status
--    (preserves mqtt_status, https_status, and all other CHECK constraints).
DO $$
DECLARE
  c_name TEXT;
BEGIN
  FOR c_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    JOIN pg_attribute att ON att.attrelid = con.conrelid
                         AND att.attnum = ANY(con.conkey)
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'device_status'
      AND con.contype = 'c'
      AND array_length(con.conkey, 1) = 1
      AND att.attname = 'status'
  LOOP
    EXECUTE format('ALTER TABLE public.device_status DROP CONSTRAINT %I', c_name);
  END LOOP;
END $$;

-- Normalize any NULL or unexpected legacy status values before re-applying the CHECK
-- (Preserves 'Online', 'Offline', and 'Waiting for device data')
UPDATE public.device_status
SET status = 'Offline'
WHERE status IS NULL
   OR status NOT IN ('Online', 'Offline', 'Waiting for device data');

ALTER TABLE public.device_status
  ADD CONSTRAINT device_status_status_check
  CHECK (status IN ('Online', 'Offline', 'Waiting for device data'));

-- 6. Reset ESP32_01 to 'Waiting for device data' only if no verified 'esp32' rows exist
UPDATE public.device_status ds
SET
  status = 'Waiting for device data',
  last_successful_transmission = NULL,
  last_protocol = NULL
WHERE ds.device_id = 'ESP32_01'
  AND NOT EXISTS (
    SELECT 1
    FROM public.environmental_readings er
    WHERE er.device_id = ds.device_id
      AND er.telemetry_origin = 'esp32'
      AND er.sample_id NOT LIKE 'TEST\_%' ESCAPE '\'
  );

COMMIT;
